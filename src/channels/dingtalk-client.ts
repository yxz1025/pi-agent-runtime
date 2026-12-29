import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export interface DingTalkImageAttachment {
  name: string;
  downloadCode: string;
}

export interface DingTalkIncomingMessage {
  msgId: string;
  conversationId: string;
  conversationType: "group" | "direct";
  conversationTitle?: string;
  senderId: string;
  senderName?: string;
  text: string;
  attachments?: DingTalkImageAttachment[];
  sessionWebhook: string;
  timestamp: number;
}

export interface DingTalkStreamHandle {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
}

interface StreamClientLike {
  config: { autoReconnect?: boolean };
  connected: boolean;
  getEndpoint(): Promise<unknown>;
  _connect(): Promise<void>;
  disconnect(): void;
  registerCallbackListener(
    topic: string,
    callback: (frame: { headers: { messageId: string }; data: string }) => void,
  ): unknown;
  socketCallBackResponse(id: string, result: unknown): void;
}

function isValidReplyUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    if (
      url.protocol === "https:" &&
      url.hostname === "oapi.dingtalk.com" &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.pathname === "/robot/sendBySession"
    ) {
      return url.href;
    }
  } catch {
    // invalid URL
  }
  return undefined;
}

function parseIncomingContent(raw: Record<string, any>): {
  text: string;
  attachments: DingTalkImageAttachment[];
} {
  let content = raw.content;
  if (typeof content === "string") {
    try {
      content = JSON.parse(content);
    } catch {
      content = {};
    }
  }
  const parts =
    raw.msgtype === "richText" && Array.isArray(content?.richText)
      ? content.richText
      : [];
  const pictures =
    raw.msgtype === "picture"
      ? [content]
      : parts.filter((part: any) => part?.type === "picture");

  const attachments: DingTalkImageAttachment[] = pictures
    .map((part: any, index: number) => {
      const code =
        typeof part?.downloadCode === "string"
          ? part.downloadCode.trim()
          : typeof part?.pictureDownloadCode === "string"
          ? part.pictureDownloadCode.trim()
          : "";
      return code ? { name: `dingtalk-image-${index + 1}`, downloadCode: code } : null;
    })
    .filter((item: DingTalkImageAttachment | null): item is DingTalkImageAttachment =>
      Boolean(item),
    );

  const rawText = (
    typeof raw.text?.content === "string"
      ? raw.text.content
      : parts
          .map((p: any) => (typeof p?.text === "string" ? p.text : ""))
          .join("")
  ).trim();

  const text =
    rawText || (attachments.length > 0 ? "请识别并解析图片内容。" : "");
  return { text, attachments };
}

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

function detectImageMimeType(buf: Buffer): string {
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
  ) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.subarray(0, 6).toString())) {
    return "image/gif";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString() === "RIFF" &&
    buf.subarray(8, 12).toString() === "WEBP"
  ) {
    return "image/webp";
  }
  throw new Error("图片格式不支持，请发送 PNG、JPEG、GIF 或 WebP 图片。");
}

function validateDingTalkDownloadUrl(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("钉钉未返回有效的图片下载链接。");
  }
  const url = new URL(value);
  const allowedHosts = [
    "dingtalk.com",
    "dingtalkapps.com",
    "alicdn.com",
    "aliyuncs.com",
  ];
  const publicOss =
    /^[a-z0-9][a-z0-9-]*\.oss-[a-z0-9-]+\.aliyuncs\.com$/.test(url.hostname) &&
    !url.hostname.includes("-internal.");
  if (
    url.protocol === "http:" &&
    publicOss &&
    !url.port &&
    !url.username &&
    !url.password
  ) {
    url.protocol = "https:";
  }
  const hostOk = allowedHosts.some(
    (h) => url.hostname === h || url.hostname.endsWith(`.${h}`),
  );
  if (url.protocol !== "https:" || !hostOk || url.username || url.password || url.port) {
    throw new Error("图片下载地址未通过安全校验。");
  }
  return url.href;
}

export async function downloadDingTalkImage(opts: {
  clientId: string;
  clientSecret: string;
  downloadCode: string;
}): Promise<{ data: string; mimeType: string }> {
  const tokenRes = await fetch("https://api.dingtalk.com/v1.0/oauth2/accessToken", {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      appKey: opts.clientId,
      appSecret: opts.clientSecret,
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(`获取钉钉令牌失败 (HTTP ${tokenRes.status})`);
  }
  const tokenData = (await tokenRes.json()) as { accessToken?: string };
  if (!tokenData.accessToken) {
    throw new Error("钉钉令牌响应缺少 accessToken");
  }

  const fileLinkRes = await fetch(
    "https://api.dingtalk.com/v1.0/robot/messageFiles/download",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-acs-dingtalk-access-token": tokenData.accessToken,
      },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        downloadCode: opts.downloadCode,
        robotCode: opts.clientId,
      }),
    },
  );
  if (!fileLinkRes.ok) {
    throw new Error(`获取钉钉图片下载链接失败 (HTTP ${fileLinkRes.status})`);
  }
  const linkData = (await fileLinkRes.json()) as { downloadUrl?: string };
  let url = validateDingTalkDownloadUrl(linkData.downloadUrl);

  let fileRes: Response | undefined;
  for (let hop = 0; hop <= 3; hop++) {
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
    if (![301, 302, 303, 307, 308].includes(res.status)) {
      fileRes = res;
      break;
    }
    const loc = res.headers.get("location");
    await res.body?.cancel().catch(() => {});
    if (!loc || hop === 3) {
      throw new Error("图片下载地址重定向异常");
    }
    url = validateDingTalkDownloadUrl(new URL(loc, url).href);
  }
  if (!fileRes || !fileRes.ok) {
    throw new Error(`下载钉钉图片失败 (HTTP ${fileRes?.status ?? "unknown"})`);
  }
  const contentLen = Number(fileRes.headers.get("content-length") || 0);
  if (contentLen > MAX_IMAGE_BYTES) {
    await fileRes.body?.cancel().catch(() => {});
    throw new Error("图片超过 10MB 限制，请压缩后重新发送。");
  }
  const arrayBuf = await fileRes.arrayBuffer();
  if (arrayBuf.byteLength > MAX_IMAGE_BYTES) {
    throw new Error("图片超过 10MB 限制，请压缩后重新发送。");
  }
  const buf = Buffer.from(arrayBuf);
  const mimeType = detectImageMimeType(buf);
  return {
    data: buf.toString("base64"),
    mimeType,
  };
}

export function splitMarkdownChunks(text: string, maxChars = 1_600): string[] {
  const points = Array.from(text);
  if (points.length <= maxChars) return [text];
  const parts: string[] = [];
  let start = 0;
  while (start < points.length) {
    const end = Math.min(start + maxChars, points.length);
    if (end === points.length) {
      parts.push(points.slice(start, end).join(""));
      break;
    }
    const slice = points.slice(start, end).join("");
    const minBreak = Math.floor(slice.length * 0.4);
    let splitOffset = slice.lastIndexOf("\n\n");
    if (splitOffset >= minBreak) {
      splitOffset += 2;
    } else {
      splitOffset = slice.lastIndexOf("\n");
      if (splitOffset >= minBreak) splitOffset += 1;
      else splitOffset = -1;
    }
    if (splitOffset > 0) {
      const chunk = slice.slice(0, splitOffset);
      parts.push(chunk);
      start += Array.from(chunk).length;
    } else {
      parts.push(slice);
      start = end;
    }
  }
  return parts;
}

export async function sendDingTalkMarkdownReply(
  sessionWebhook: string,
  text: string,
  title = "AI 回复",
): Promise<void> {
  const chunks = splitMarkdownChunks(text.trim() || "(空回复)");
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const chunkTitle =
      chunks.length > 1 ? `${title} (${i + 1}/${chunks.length})` : title;
    const res = await fetch(sessionWebhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        msgtype: "markdown",
        markdown: {
          title: chunkTitle,
          text: chunk,
        },
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`钉钉 Markdown 回复失败 (HTTP ${res.status}): ${errText}`);
    }
  }
}

export async function sendDingTalkProactiveMarkdown(opts: {
  clientId: string;
  clientSecret: string;
  conversationId: string;
  conversationType: "group" | "direct";
  title: string;
  text: string;
}): Promise<void> {
  const tokenRes = await fetch("https://api.dingtalk.com/v1.0/oauth2/accessToken", {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      appKey: opts.clientId,
      appSecret: opts.clientSecret,
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(`获取钉钉 AccessToken 失败 (HTTP ${tokenRes.status})`);
  }
  const tokenData = (await tokenRes.json()) as { accessToken?: string };
  if (!tokenData.accessToken) throw new Error("钉钉 AccessToken 响应无效");

  const chunks = splitMarkdownChunks(opts.text.trim() || "(空结果)");
  for (let i = 0; i < chunks.length; i++) {
    const chunkTitle =
      chunks.length > 1 ? `${opts.title} (${i + 1}/${chunks.length})` : opts.title;
    const msgParam = JSON.stringify({ title: chunkTitle, text: chunks[i] });
    const endpoint =
      opts.conversationType === "group"
        ? "https://api.dingtalk.com/v1.0/robot/groupMessages/send"
        : "https://api.dingtalk.com/v1.0/robot/oToMessages/batchSend";
    const body =
      opts.conversationType === "group"
        ? {
            robotCode: opts.clientId,
            openConversationId: opts.conversationId,
            msgKey: "sampleMarkdown",
            msgParam,
          }
        : {
            robotCode: opts.clientId,
            userIds: [opts.conversationId],
            msgKey: "sampleMarkdown",
            msgParam,
          };
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-acs-dingtalk-access-token": tokenData.accessToken,
      },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`钉钉主动推送失败 (HTTP ${res.status}): ${errText}`);
    }
  }
}

export class DingTalkCardSender {
  private token: { value: string; expires: number } | undefined;

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly cardTemplateId: string,
    private readonly cardContentKey = "content",
  ) {}

  private async getAccessToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.token && this.token.expires > Date.now()) {
      return this.token.value;
    }
    const res = await fetch("https://api.dingtalk.com/v1.0/oauth2/accessToken", {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        appKey: this.clientId,
        appSecret: this.clientSecret,
      }),
    });
    if (!res.ok) {
      throw new Error(`获取钉钉 AccessToken 失败 (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { accessToken?: string; expireIn?: number };
    if (!data.accessToken) throw new Error("钉钉 AccessToken 响应无效");
    this.token = {
      value: data.accessToken,
      expires: Date.now() + Math.max(0, (Number(data.expireIn) || 7200) - 60) * 1000,
    };
    return this.token.value;
  }

  private async callCardApi(
    url: string,
    method: "POST" | "PUT",
    body: Record<string, unknown>,
  ): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const accessToken = await this.getAccessToken(attempt > 0);
      const res = await fetch(url, {
        method,
        headers: {
          "content-type": "application/json",
          "x-acs-dingtalk-access-token": accessToken,
        },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify(body),
      });
      if (res.ok) return;
      if (res.status === 401 && attempt === 0) continue;
      const errText = await res.text().catch(() => "");
      throw new Error(`钉钉 AI 卡片接口错误 (HTTP ${res.status}): ${errText}`);
    }
  }

  async createAndDeliver(input: {
    conversationId: string;
    conversationType: "group" | "direct";
    senderId: string;
    initialText: string;
  }): Promise<string> {
    const outTrackId = `ar-${randomUUID()}`;
    const openSpaceId =
      input.conversationType === "group"
        ? `dtv1.card//IM_GROUP.${input.conversationId}`
        : `dtv1.card//IM_ROBOT.${input.senderId}`;
    const payload: Record<string, unknown> = {
      cardTemplateId: this.cardTemplateId,
      outTrackId,
      cardData: {
        cardParamMap: {
          [this.cardContentKey]: input.initialText,
          flowStatus: "1",
        },
      },
      callbackType: "STREAM",
      imGroupOpenSpaceModel: { supportForward: true },
      imRobotOpenSpaceModel: { supportForward: true },
      openSpaceId,
      userIdType: 1,
    };
    if (input.conversationType === "group") {
      payload.imGroupOpenDeliverModel = { robotCode: this.clientId };
    } else {
      payload.imRobotOpenDeliverModel = {
        spaceType: "IM_ROBOT",
        robotCode: this.clientId,
      };
    }
    await this.callCardApi(
      "https://api.dingtalk.com/v1.0/card/instances/createAndDeliver",
      "POST",
      payload,
    );
    return outTrackId;
  }

  async streamUpdate(
    outTrackId: string,
    content: string,
    isFinalize: boolean,
  ): Promise<void> {
    await this.callCardApi(
      "https://api.dingtalk.com/v1.0/card/streaming",
      "PUT",
      {
        outTrackId,
        guid: randomUUID(),
        key: this.cardContentKey,
        content,
        isFull: true,
        isFinalize,
        isError: false,
      },
    );
  }
}

export function createDingTalkStreamConnection(opts: {
  clientId: string;
  clientSecret: string;
  onStatus: (
    status: "connected" | "reconnecting" | "error",
    error?: string,
  ) => void;
  onMessage: (msg: DingTalkIncomingMessage) => Promise<void>;
}): DingTalkStreamHandle {
  let current: StreamClientLike | undefined;
  let stopped = true;
  let monitor: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  const seen = new Map<string, number>();
  const pending = new Set<string>();

  function pruneSeen() {
    const now = Date.now();
    for (const [k, t] of seen) {
      if (now - t > 60 * 60_000) seen.delete(k);
    }
    while (seen.size > 2_000) {
      const first = seen.keys().next().value;
      if (first) seen.delete(first);
      else break;
    }
  }

  async function bounded<T>(op: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        op,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error("钉钉 Stream 连接超时")), 15_000);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function closeCurrent() {
    const old = current;
    current = undefined;
    try {
      old?.disconnect();
    } catch {
      // ignore
    }
  }

  async function open(epoch: number) {
    let sdk: { DWClient: new (cfg: any) => StreamClientLike; TOPIC_ROBOT: string };
    try {
      sdk = require("dingtalk-stream");
    } catch {
      throw new Error("未安装 dingtalk-stream 依赖");
    }

    const client = new sdk.DWClient({
      clientId: opts.clientId,
      clientSecret: opts.clientSecret,
      debug: false,
      keepAlive: true,
    });
    client.config.autoReconnect = false;
    current = client;

    client.registerCallbackListener(sdk.TOPIC_ROBOT, (frame) => {
      if (current !== client || stopped) return;
      void (async () => {
        let raw: Record<string, any>;
        try {
          raw = JSON.parse(frame.data);
        } catch {
          client.socketCallBackResponse(frame.headers.messageId, { errcode: 0, errmsg: "ok" });
          return;
        }
        const { text, attachments } = parseIncomingContent(raw ?? {});
        const msgId = raw?.msgId;
        const conversationId = raw?.conversationId;
        const senderId = raw?.senderStaffId || raw?.senderId;
        const sessionWebhook = isValidReplyUrl(raw?.sessionWebhook);

        if (
          (!text && attachments.length === 0) ||
          typeof msgId !== "string" ||
          typeof conversationId !== "string" ||
          typeof senderId !== "string" ||
          !sessionWebhook
        ) {
          client.socketCallBackResponse(frame.headers.messageId, { errcode: 0, errmsg: "ok" });
          return;
        }

        pruneSeen();
        if (seen.has(msgId)) {
          client.socketCallBackResponse(frame.headers.messageId, { errcode: 0, errmsg: "ok" });
          return;
        }
        if (pending.has(msgId)) return;
        pending.add(msgId);
        // Acknowledge immediately so DingTalk does not redeliver during long agent runs
        seen.set(msgId, Date.now());
        client.socketCallBackResponse(frame.headers.messageId, { errcode: 0, errmsg: "ok" });

        const conversationType: "group" | "direct" =
          String(raw.conversationType) === "2" ? "group" : "direct";
        const conversationTitle =
          conversationType === "group" && typeof raw.conversationTitle === "string"
            ? raw.conversationTitle.trim().slice(0, 200)
            : undefined;
        const senderName =
          typeof raw.senderNick === "string" && raw.senderNick.trim()
            ? raw.senderNick.trim().slice(0, 120)
            : undefined;

        try {
          await opts.onMessage({
            msgId,
            conversationId,
            conversationType,
            conversationTitle,
            senderId,
            senderName,
            text,
            ...(attachments.length > 0 ? { attachments } : {}),
            sessionWebhook,
            timestamp: Number(raw.createAt) || Date.now(),
          });
        } catch {
          // Errors are handled and replied by ChannelManager
        } finally {
          pending.delete(msgId);
          pruneSeen();
        }
      })();
    });

    try {
      await bounded(client.getEndpoint());
      if (stopped || epoch !== generation) throw new Error("连接已取消");
      await bounded(client._connect());
      if (stopped || epoch !== generation) throw new Error("连接已取消");
    } catch (error) {
      if (current === client) current = undefined;
      try {
        client.disconnect();
      } catch {
        // ignore
      }
      throw error;
    }
  }

  function scheduleMonitor(epoch: number) {
    if (stopped || epoch !== generation) return;
    monitor = setTimeout(async () => {
      try {
        if (!current?.connected) {
          opts.onStatus("reconnecting");
          closeCurrent();
          await open(epoch);
          opts.onStatus("connected");
        }
      } catch (err) {
        if (!stopped && epoch === generation) {
          opts.onStatus(
            "reconnecting",
            err instanceof Error ? err.message : String(err),
          );
        }
      } finally {
        scheduleMonitor(epoch);
      }
    }, 5_000);
    monitor.unref?.();
  }

  return {
    async connect() {
      stopped = false;
      const epoch = ++generation;
      try {
        await open(epoch);
        opts.onStatus("connected");
        scheduleMonitor(epoch);
      } catch (err) {
        stopped = true;
        closeCurrent();
        const msg =
          err instanceof Error ? err.message : "钉钉连接失败，请检查凭证和网络";
        opts.onStatus("error", msg);
        throw new Error(msg);
      }
    },
    async disconnect() {
      stopped = true;
      generation++;
      if (monitor) {
        clearTimeout(monitor);
        monitor = undefined;
      }
      closeCurrent();
      seen.clear();
      pending.clear();
    },
  };
}
