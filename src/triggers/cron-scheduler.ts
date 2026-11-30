import type { StateStore } from "../store/store.ts";
import type { TriggerRegistry } from "./trigger-registry.ts";

function matchesCronField(field: string, value: number, min: number, max: number): boolean {
  for (const part of field.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed === "*") return true;

    const [rangePart, stepPart] = trimmed.split("/");
    const step = stepPart ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) continue;

    if (rangePart === "*") {
      if ((value - min) % step === 0) return true;
      continue;
    }

    const [startStr, endStr] = rangePart.split("-");
    const start = Number(startStr);
    const end = endStr !== undefined ? Number(endStr) : stepPart ? max : start;
    if (!Number.isInteger(start) || !Number.isInteger(end)) continue;
    if (value >= start && value <= end && (value - start) % step === 0) {
      return true;
    }
  }
  return false;
}

/**
 * Standard 5-field cron matcher: minute hour day-of-month month day-of-week (0-6, Sun=0).
 */
export function matchesCronExpression(expr: string, date: Date): boolean {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minF, hourF, domF, monthF, dowF] = fields;
  return (
    matchesCronField(minF, date.getMinutes(), 0, 59) &&
    matchesCronField(hourF, date.getHours(), 0, 23) &&
    matchesCronField(domF, date.getDate(), 1, 31) &&
    matchesCronField(monthF, date.getMonth() + 1, 1, 12) &&
    matchesCronField(dowF, date.getDay(), 0, 6)
  );
}

export class CronScheduler {
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly triggers: TriggerRegistry,
    private readonly store: StateStore,
    private readonly pollIntervalMs = 15_000,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.pollIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async tick(now = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const minuteSlot = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}T${now.getHours()}:${now.getMinutes()}`;
      const list = await this.triggers.list();
      for (const trigger of list) {
        if (!trigger.enabled || !trigger.cron) continue;
        if (!matchesCronExpression(trigger.cron, now)) continue;
        const slotKey = `${trigger.id}:${minuteSlot}`;
        // Distributed deduplication across all replicas via StateStore
        const acquired = await this.store.tryAcquireCronSlot(slotKey);
        if (!acquired) continue;
        await this.triggers.fire(trigger.id, {
          idempotencyKey: `cron:${slotKey}`,
          payload: {
            scheduledAt: now.toISOString(),
            triggerType: "cron",
          },
        });
      }
    } finally {
      this.running = false;
    }
  }
}
