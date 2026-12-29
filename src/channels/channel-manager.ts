import { createHash, randomUUID } from "node:crypto";
import type { RuntimeEventBus } from "../events/event-bus.ts";
import type { StateStore } from "../store/store.ts";
import type {
  ChannelConnectionStatus,
  ChannelGroupRecord,
  ChannelRecord,
  CompactionSummary,
  RunInputImage,
  RunRecord,
  StartRunInput,
} from "../types.ts";
import {
  createDingTalkStreamConnection,
  DingTalkCardSender,
  downloadDingTalkImage,
  sendDingTalkMarkdownReply,
  sendDingTalkProactiveMarkdown,
  type DingTalkIncomingMessage,
  type DingTalkStreamHandle,
} from "./dingtalk-client.ts";

export interface ChannelRuntimeHost {
  startAgentRun(agentId: string, input: StartRunInput): Promise<RunRecord>;
  compactSession(sessionId: string, instructions?: string): Promise<CompactionSummary>;
}

interface ActiveConnectionState {
  handle: DingTalkStreamHandle;
  status: ChannelConnectionStatus;
  lastError?: string;
  leaseTimer?: NodeJS.Timeout;
  isLeader: boolean;
}

const CHANNEL_LEASE_TTL_MS = 30_000;
const CHANNEL_LEASE_RENEW_MS = 10_000;
const CHANNEL_STANDBY_RETRY_MS = 15_000;

function channelLeaseKey(channelId: string): string {
  return `channel_lease:${channelId}`;
}

function makeGroupId(channelId: string, conversationId: string): string {
  const hash = createHash("sha256")
    .update(`${channelId}:${conversationId}`)
    .digest("hex")
    .slice(0, 16);
  return `grp_${hash}`;
}

function parseBuiltInCommand(text: string):
  | { type: "compact"; instructions?: string }
  | { type: "new" }
  | null {
  const trimmed = text.trim();
  if (/^\/(new|reset|新会话|重置会话)$/i.test(trimmed)) {
    return { type: "new" };
  }
  const compactMatch = trimmed.match(/^\/(compact|压缩)(?:\s+([\s\S]+))?$/i);
  if (compactMatch) {
    return {
      type: "compact",
      instructions: compactMatch[2]?.trim() || undefined,
    };
  }
  return null;
}

const DINGTALK_GROUP_IDLE_COMPACT_MS = 4 * 60 * 60 * 1000; // 4 hours

function shanghaiDayKey(ms: number): string {
  // Asia/Shanghai (UTC+8) calendar day for natural cross-day detection
  const shifted = new Date(ms + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

function shouldAutoCompactDingTalkGroup(prevLastActiveAt?: string): boolean {
  if (!prevLastActiveAt) return false;
  const prevMs = Date.parse(prevLastActiveAt);
  if (!Number.isFinite(prevMs)) return false;
  const nowMs = Date.now();
  if (nowMs - prevMs >= DINGTALK_GROUP_IDLE_COMPACT_MS) return true;
  return shanghaiDayKey(nowMs) !== shanghaiDayKey(prevMs);
}

const DINGTALK_MARKDOWN_HINT =
  "钉钉回复排版要求：使用钉钉支持的简洁 Markdown（适量标题、加粗、列表、引用，段落间留空行，避免复杂 HTML 或超宽表格）；表达清晰完整，直接回答本轮问题。";

export class ChannelManager {
  private readonly connections = new Map<string, ActiveConnectionState>();
  private readonly standbyTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly store: StateStore,
    private readonly events: RuntimeEventBus,
    private readonly host: ChannelRuntimeHost,
    private readonly instanceId: string = `inst_${randomUUID().slice(0, 8)}`,
  ) {}

  async init(): Promise<void> {
    const channels = await this.store.listChannels();
    for (const ch of channels) {
      if (ch.enabled && ch.boundAgentId) {
        void this.syncChannel(ch.id).catch(() => {});
      }
    }
  }

  async close(): Promise<void> {
    for (const timer of this.standbyTimers.values()) clearTimeout(timer);
    this.standbyTimers.clear();
    const ids = [...this.connections.keys()];
    await Promise.all(ids.map((id) => this.stopChannel(id)));
  }

  getStatus(channelId: string): {
    status: ChannelConnectionStatus;
    lastError?: string;
  } {
    const state = this.connections.get(channelId);
    if (!state) return { status: "disconnected" };
    return { status: state.status, lastError: state.lastError };
  }

  async deliverProactiveMarkdown(opts: {
    channelId: string;
    groupId?: string;
    conversationId?: string;
    title: string;
    text: string;
  }): Promise<void> {
    const channel = await this.store.getChannel(opts.channelId);
    if (!channel) throw new Error(`消息通道 "${opts.channelId}" 不存在`);
    let conversationId = opts.conversationId;
    let conversationType: "group" | "direct" = "group";
    if (opts.groupId) {
      const group = await this.store.getChannelGroup(opts.groupId);
      if (group && group.channelId === channel.id) {
        conversationId = group.conversationId;
        conversationType = group.conversationType;
      }
    }
    if (!conversationId) {
      throw new Error("未指定推送目标群或会话 ID");
    }
    if (channel.type === "dingtalk") {
      await sendDingTalkProactiveMarkdown({
        clientId: channel.credentials.clientId,
        clientSecret: channel.credentials.clientSecret,
        conversationId,
        conversationType,
        title: opts.title,
        text: opts.text,
      });
    }
  }

  private clearStandby(channelId: string): void {
    const t = this.standbyTimers.get(channelId);
    if (t) {
      clearTimeout(t);
      this.standbyTimers.delete(channelId);
    }
  }

  async stopChannel(channelId: string): Promise<void> {
    this.clearStandby(channelId);
    const existing = this.connections.get(channelId);
    this.connections.delete(channelId);
    if (existing) {
      if (existing.leaseTimer) clearInterval(existing.leaseTimer);
      await existing.handle.disconnect().catch(() => {});
      if (existing.isLeader) {
        await this.store
          .releaseSessionLock(channelLeaseKey(channelId), this.instanceId)
          .catch(() => {});
      }
    }
  }

  async syncChannel(channelId: string): Promise<void> {
    await this.stopChannel(channelId);
    const channel = await this.store.getChannel(channelId);
    if (!channel || !channel.enabled || !channel.boundAgentId) {
      return;
    }
    if (!channel.credentials.clientId || !channel.credentials.clientSecret) {
      this.connections.set(channelId, {
        handle: { connect: async () => {}, disconnect: async () => {} },
        status: "error",
        lastError: "缺少 App Key 或 App Secret",
        isLeader: false,
      });
      return;
    }

    // Multi-replica leader election via distributed lease lock so only 1 replica connects per channel
    const acquired = await this.store
      .acquireSessionLock(
        channelLeaseKey(channelId),
        this.instanceId,
        CHANNEL_LEASE_TTL_MS,
      )
      .catch(() => true);

    if (!acquired) {
      // Another replica holds the Stream connection; stay in passive standby for automatic failover
      const retry = setTimeout(() => {
        this.standbyTimers.delete(channelId);
        void this.syncChannel(channelId).catch(() => {});
      }, CHANNEL_STANDBY_RETRY_MS);
      retry.unref?.();
      this.standbyTimers.set(channelId, retry);
      return;
    }

    if (channel.type === "dingtalk") {
      const state: ActiveConnectionState = {
        handle: { connect: async () => {}, disconnect: async () => {} },
        status: "connecting",
        isLeader: true,
      };
      const handle = createDingTalkStreamConnection({
        clientId: channel.credentials.clientId,
        clientSecret: channel.credentials.clientSecret,
        onStatus: (st, err) => {
          state.status = st;
          state.lastError = err;
        },
        onMessage: (msg) => this.handleDingTalkMessage(channelId, msg),
      });
      state.handle = handle;
      state.leaseTimer = setInterval(() => {
        void this.store
          .acquireSessionLock(
            channelLeaseKey(channelId),
            this.instanceId,
            CHANNEL_LEASE_TTL_MS,
          )
          .then((stillLeader) => {
            if (!stillLeader) {
              // Lost lease: step down cleanly and enter standby
              void this.syncChannel(channelId).catch(() => {});
            }
          })
          .catch(() => {});
      }, CHANNEL_LEASE_RENEW_MS);
      state.leaseTimer.unref?.();
      this.connections.set(channelId, state);
      await handle.connect();
    }
  }

  private async upsertDiscoveredGroup(
    channel: ChannelRecord,
    msg: DingTalkIncomingMessage,
  ): Promise<{ group: ChannelGroupRecord; prevLastActiveAt?: string }> {
    const now = new Date().toISOString();
    const existing = await this.store.getChannelGroupByConversation(
      channel.id,
      msg.conversationId,
    );
    if (existing) {
      const prevLastActiveAt = existing.lastActiveAt;
      const updated: ChannelGroupRecord = {
        ...existing,
        title:
          msg.conversationTitle ||
          existing.title ||
          (msg.conversationType === "direct"
            ? msg.senderName || `单聊 ${msg.senderId.slice(0, 8)}`
            : `群聊 ${msg.conversationId.slice(0, 10)}`),
        messageCount: existing.messageCount + 1,
        lastSenderName: msg.senderName || existing.lastSenderName,
        lastActiveAt: now,
        updatedAt: now,
      };
      await this.store.saveChannelGroup(updated);
      return { group: updated, prevLastActiveAt };
    }

    const defaultTitle =
      msg.conversationTitle ||
      (msg.conversationType === "direct"
        ? msg.senderName || `单聊 ${msg.senderId.slice(0, 8)}`
        : `群聊 ${msg.conversationId.slice(0, 10)}`);

    const fresh: ChannelGroupRecord = {
      id: makeGroupId(channel.id, msg.conversationId),
      channelId: channel.id,
      conversationId: msg.conversationId,
      conversationType: msg.conversationType,
      title: defaultTitle,
      enabled: channel.config.autoReplyGroups !== false,
      sessionId: `sess_ch_${randomUUID().replace(/-/g, "").slice(0, 14)}`,
      messageCount: 1,
      lastSenderName: msg.senderName,
      lastActiveAt: now,
      createdAt: now,
      updatedAt: now,
    };
    await this.store.saveChannelGroup(fresh);
    return { group: fresh };
  }

  private async handleDingTalkMessage(
    channelId: string,
    msg: DingTalkIncomingMessage,
  ): Promise<void> {
    const channel = await this.store.getChannel(channelId);
    if (!channel || !channel.enabled || !channel.boundAgentId) return;

    // Auto-discover and record the group/DM before allowlist checks so admins can see & manage it
    const { group, prevLastActiveAt } = await this.upsertDiscoveredGroup(
      channel,
      msg,
    );

    if (!group.enabled) {
      return;
    }
    const allowedConvs = channel.config.allowedConversationIds ?? [];
    if (allowedConvs.length > 0 && !allowedConvs.includes(msg.conversationId)) {
      return;
    }
    const allowedSenders = channel.config.allowedSenderIds ?? [];
    if (allowedSenders.length > 0 && !allowedSenders.includes(msg.senderId)) {
      return;
    }

    const cmd = parseBuiltInCommand(msg.text);
    if (cmd?.type === "new") {
      const nextSessionId = `sess_ch_${randomUUID().replace(/-/g, "").slice(0, 14)}`;
      group.sessionId = nextSessionId;
      group.updatedAt = new Date().toISOString();
      await this.store.saveChannelGroup(group);
      await sendDingTalkMarkdownReply(
        msg.sessionWebhook,
        `已为当前${group.conversationType === "group" ? "群" : "会话"}重置上下文（新会话 \`${nextSessionId}\`）。`,
        "会话已重置",
      );
      return;
    }

    if (cmd?.type === "compact") {
      try {
        const summary = await this.host.compactSession(
          group.sessionId,
          cmd.instructions,
        );
        await sendDingTalkMarkdownReply(
          msg.sessionWebhook,
          `上下文压缩完成（状态：${summary.outcome}）：\`${summary.beforeTokens}\` → \`${summary.afterTokens}\` tokens。`,
          "上下文已压缩",
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await sendDingTalkMarkdownReply(
          msg.sessionWebhook,
          `上下文压缩未执行：${message}`,
          "上下文压缩",
        );
      }
      return;
    }

    // Download up to 4 DingTalk image attachments if present
    const downloadedImages: RunInputImage[] = [];
    if (msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments.slice(0, 4)) {
        try {
          const img = await downloadDingTalkImage({
            clientId: channel.credentials.clientId,
            clientSecret: channel.credentials.clientSecret,
            downloadCode: att.downloadCode,
          });
          downloadedImages.push({
            name: att.name,
            data: img.data,
            mimeType: img.mimeType,
          });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          await sendDingTalkMarkdownReply(
            msg.sessionWebhook,
            `图片读取失败：${errMsg}`,
            "图片读取失败",
          ).catch(() => {});
          return;
        }
      }
    }

    // Enforce bound Agent's sessionTtlSec: auto-rotate expired group session
    const boundAgent = await this.store.getAgent(channel.boundAgentId);
    const ttlSec = boundAgent?.config.resources.sessionTtlSec ?? 0;
    if (ttlSec > 0 && prevLastActiveAt) {
      const elapsedMs = Date.now() - Date.parse(prevLastActiveAt);
      if (Number.isFinite(elapsedMs) && elapsedMs >= ttlSec * 1000) {
        group.sessionId = `sess_ch_${randomUUID().replace(/-/g, "").slice(0, 14)}`;
        group.updatedAt = new Date().toISOString();
        await this.store.saveChannelGroup(group);
      }
    }

    // DingTalk group isolation: auto-compact before answering if cross-day or idle >= 4 hours
    if (
      msg.conversationType === "group" &&
      shouldAutoCompactDingTalkGroup(prevLastActiveAt)
    ) {
      await this.host.compactSession(group.sessionId).catch(() => {});
    }

    const senderTag =
      msg.conversationType === "group" && (msg.senderName || msg.senderId)
        ? `[${msg.senderName || msg.senderId}] `
        : "";
    const groupAntiBleed =
      msg.conversationType === "group"
        ? "\n\n（注意：以上为本轮最新提问，请严格围绕该问题中的具体对象/ID作答，不要沿用历史轮次的旧ID或旧任务。）"
        : "";
    const groupPromptNote = group.responsePrompt?.trim()
      ? `\n\n[当前群专属指令] ${group.responsePrompt.trim()}`
      : "";
    const prompt = `${senderTag}${msg.text}${groupAntiBleed}${groupPromptNote}\n\n[${DINGTALK_MARKDOWN_HINT}]`;

    const cardSender = channel.config.cardTemplateId?.trim()
      ? new DingTalkCardSender(
          channel.credentials.clientId,
          channel.credentials.clientSecret,
          channel.config.cardTemplateId.trim(),
          channel.config.cardContentKey?.trim() || "content",
        )
      : undefined;

    let cardTrackId: string | undefined;
    if (cardSender) {
      try {
        cardTrackId = await cardSender.createAndDeliver({
          conversationId: msg.conversationId,
          conversationType: msg.conversationType,
          senderId: msg.senderId,
          initialText: "思考中...",
        });
      } catch {
        cardTrackId = undefined;
      }
    }

    try {
      const run = await this.host.startAgentRun(channel.boundAgentId, {
        sessionId: group.sessionId,
        mode: "stream",
        input: {
          prompt,
          ...(downloadedImages.length > 0 ? { images: downloadedImages } : {}),
        },
        callerContext: {
          userId: msg.senderId,
          metadata: {
            channelId: channel.id,
            channelType: channel.type,
            groupId: group.id,
            conversationId: msg.conversationId,
            conversationType: msg.conversationType,
          },
        },
      });

      const finalText = await this.waitForRunAndStream(run.id, async (deltaAcc, isDone) => {
        if (cardSender && cardTrackId) {
          await cardSender
            .streamUpdate(cardTrackId, deltaAcc || "处理中...", isDone)
            .catch(() => {});
        }
      });

      if (cardSender && cardTrackId) {
        await cardSender
          .streamUpdate(cardTrackId, finalText || "(无回复内容)", true)
          .catch(async () => {
            await sendDingTalkMarkdownReply(
              msg.sessionWebhook,
              finalText || "(无回复内容)",
              group.alias || group.title,
            );
          });
      } else {
        await sendDingTalkMarkdownReply(
          msg.sessionWebhook,
          finalText || "(无回复内容)",
          group.alias || group.title,
        );
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const replyText = `执行出错：${errMsg}`;
      if (cardSender && cardTrackId) {
        await cardSender.streamUpdate(cardTrackId, replyText, true).catch(() => {});
      } else {
        await sendDingTalkMarkdownReply(msg.sessionWebhook, replyText, "执行失败").catch(() => {});
      }
    }
  }

  private waitForRunAndStream(
    runId: string,
    onProgress: (text: string, isDone: boolean) => Promise<void>,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      let acc = "";
      let lastFlushedAt = 0;
      let unsubscribe: (() => void) | undefined;

      const finish = (err?: Error, output?: string) => {
        unsubscribe?.();
        unsubscribe = undefined;
        if (err) reject(err);
        else resolve(output ?? acc);
      };

      void this.events
        .subscribeWithStoreReplay(runId, (event) => {
          if (event.type === "message.delta" && typeof event.data?.delta === "string") {
            acc += event.data.delta;
            const now = Date.now();
            if (now - lastFlushedAt >= 600) {
              lastFlushedAt = now;
              void onProgress(acc, false);
            }
          } else if (event.type === "run.completed") {
            const out =
              acc ||
              (typeof event.data?.outputText === "string"
                ? event.data.outputText
                : "");
            finish(undefined, out);
          } else if (event.type === "run.failed") {
            const msg =
              typeof (event.data?.error as any)?.message === "string"
                ? (event.data.error as any).message
                : "Agent 运行失败";
            finish(new Error(msg));
          } else if (event.type === "run.cancelled") {
            finish(new Error("运行已取消"));
          }
        })
        .then((unsub) => {
          unsubscribe = unsub;
        })
        .catch((err) => {
          finish(err instanceof Error ? err : new Error(String(err)));
        });
    });
  }
}
