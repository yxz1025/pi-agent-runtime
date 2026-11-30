import { randomUUID } from "node:crypto";
import type { StateStore } from "../store/store.ts";
import type { RuntimeEvent } from "../types.ts";

export type EventListener = (event: RuntimeEvent) => void;

const MAX_REPLAY_EVENTS_PER_RUN = 500;

export class RuntimeEventBus {
  private readonly listeners = new Map<string, Set<EventListener>>();
  private readonly globalListeners = new Set<EventListener>();
  private readonly history = new Map<string, RuntimeEvent[]>();
  private readonly seenEventIds = new Set<string>();
  private store: StateStore | undefined;
  private unsubscribeCluster: (() => void) | undefined;

  attachStore(store: StateStore): void {
    this.detachStore();
    this.store = store;
    this.unsubscribeCluster = store.subscribeSignals((signal) => {
      if (signal.type === "run_event") {
        this.deliverLocal(signal.event);
      }
    });
  }

  detachStore(): void {
    this.unsubscribeCluster?.();
    this.unsubscribeCluster = undefined;
    this.store = undefined;
  }

  private deliverLocal(event: RuntimeEvent): void {
    if (this.seenEventIds.has(event.id)) return;
    this.seenEventIds.add(event.id);
    if (this.seenEventIds.size > 10_000) {
      const first = this.seenEventIds.values().next().value;
      if (first) this.seenEventIds.delete(first);
    }

    const bucket = this.history.get(event.runId) ?? [];
    bucket.push(event);
    if (bucket.length > MAX_REPLAY_EVENTS_PER_RUN) {
      bucket.splice(0, bucket.length - MAX_REPLAY_EVENTS_PER_RUN);
    }
    this.history.set(event.runId, bucket);

    const runListeners = this.listeners.get(event.runId);
    if (runListeners) {
      for (const listener of runListeners) {
        try {
          listener(event);
        } catch {
          // Listener errors must never crash execution
        }
      }
    }
    for (const listener of this.globalListeners) {
      try {
        listener(event);
      } catch {
        // Ignore
      }
    }
  }

  emit(
    runId: string,
    sessionId: string,
    type: RuntimeEvent["type"],
    data: Record<string, unknown> = {},
  ): RuntimeEvent {
    const event: RuntimeEvent = {
      id: randomUUID(),
      runId,
      sessionId,
      type,
      timestamp: new Date().toISOString(),
      data,
    };

    this.deliverLocal(event);

    if (this.store) {
      void this.store.appendRunEvent(event).catch(() => {});
      void this.store
        .publishSignal({ type: "run_event", event })
        .catch(() => {});
    }

    return event;
  }

  subscribe(
    runId: string,
    listener: EventListener,
    replay = true,
  ): () => void {
    if (replay) {
      for (const past of this.history.get(runId) ?? []) {
        listener(past);
      }
    }
    let set = this.listeners.get(runId);
    if (!set) {
      set = new Set<EventListener>();
      this.listeners.set(runId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.listeners.delete(runId);
      }
    };
  }

  /**
   * Cross-instance SSE subscription: replays persisted events from StateStore first,
   * then streams live events arriving locally or via PG LISTEN/NOTIFY.
   */
  async subscribeWithStoreReplay(
    runId: string,
    listener: EventListener,
  ): Promise<() => void> {
    const delivered = new Set<string>();
    const wrapped: EventListener = (event) => {
      if (delivered.has(event.id)) return;
      delivered.add(event.id);
      listener(event);
    };

    if (this.store) {
      const persisted = await this.store.listRunEvents(runId);
      for (const event of persisted) {
        wrapped(event);
      }
    }
    return this.subscribe(runId, wrapped, true);
  }

  subscribeAll(listener: EventListener): () => void {
    this.globalListeners.add(listener);
    return () => {
      this.globalListeners.delete(listener);
    };
  }

  getHistory(runId: string): RuntimeEvent[] {
    return [...(this.history.get(runId) ?? [])];
  }
}
