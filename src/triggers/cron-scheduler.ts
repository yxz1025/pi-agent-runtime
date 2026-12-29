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

function getDatePartsInTimeZone(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dow: number;
} {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
      hour12: false,
    });
    const map: Record<string, string> = {};
    for (const part of fmt.formatToParts(date)) {
      map[part.type] = part.value;
    }
    const dowMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    const rawHour = Number(map.hour);
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
      hour: rawHour === 24 ? 0 : rawHour,
      minute: Number(map.minute),
      dow: dowMap[map.weekday] ?? date.getDay(),
    };
  } catch {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
      dow: date.getDay(),
    };
  }
}

/**
 * Standard 5-field cron matcher: minute hour day-of-month month day-of-week (0-6, Sun=0).
 * Evaluates in the specified IANA timezone (default: Asia/Shanghai).
 */
export function matchesCronExpression(
  expr: string,
  date: Date,
  timeZone = "Asia/Shanghai",
): boolean {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const [minF, hourF, domF, monthF, dowF] = fields;
  const p = getDatePartsInTimeZone(date, timeZone);
  return (
    matchesCronField(minF, p.minute, 0, 59) &&
    matchesCronField(hourF, p.hour, 0, 23) &&
    matchesCronField(domF, p.day, 1, 31) &&
    matchesCronField(monthF, p.month, 1, 12) &&
    matchesCronField(dowF, p.dow, 0, 6)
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
      const list = await this.triggers.list();
      for (const trigger of list) {
        if (!trigger.enabled || !trigger.cron) continue;
        const tz = trigger.timezone?.trim() || "Asia/Shanghai";
        if (!matchesCronExpression(trigger.cron, now, tz)) continue;
        const p = getDatePartsInTimeZone(now, tz);
        const minuteSlot = `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
        const slotKey = `${trigger.id}:${minuteSlot}`;
        // Distributed deduplication across all replicas via StateStore
        const acquired = await this.store.tryAcquireCronSlot(slotKey);
        if (!acquired) continue;
        await this.triggers
          .fire(trigger.id, {
            idempotencyKey: `cron:${slotKey}`,
            payload: {
              scheduledAt: now.toISOString(),
              timezone: tz,
              triggerType: "cron",
            },
          })
          .catch(() => {});
      }
    } finally {
      this.running = false;
    }
  }
}
