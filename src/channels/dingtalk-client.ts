import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export interface DingTalkIncomingMessage {
  msgId: string;
  conversationId: string;
  conversationType: "group" | "direct";
  conversationTitle?: string;
  senderId: string;
  senderName?: string;
  text: string;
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

function parseIncomingText(raw: Record<string, any>): string {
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
  const text = (
    typeof raw.text?.content === "string"
      ? raw.text.content
      : parts
          .map((p: any) => (typeof p?.text === "string" ? p.text : ""))
          .join("")
  ).trim();
  return text;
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
        const text = parseIncomingText(raw ?? {});
        const msgId = raw?.msgId;
        const conversationId = raw?.conversationId;
        const senderId = raw?.senderStaffId || raw?.senderId;
        const sessionWebhook = isValidReplyUrl(raw?.sessionWebhook);

        if (
          !text ||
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
