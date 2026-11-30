import { createHmac } from "node:crypto";

export interface WebhookDispatchOptions {
  secret?: string;
  timeoutMs?: number;
  maxAttempts?: number;
}

export function signPayloadHmac(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf-8").digest("hex");
}

export async function dispatchSignedWebhook(
  url: string,
  payload: Record<string, unknown>,
  opts: WebhookDispatchOptions = {},
): Promise<{ ok: boolean; status: number; attempts: number }> {
  const rawBody = JSON.stringify(payload);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "user-agent": "agent-runtime/0.1.0",
  };
  if (opts.secret) {
    headers["x-runtime-signature"] = `sha256=${signPayloadHmac(rawBody, opts.secret)}`;
  }

  const maxAttempts = Math.max(1, opts.maxAttempts ?? 3);
  const timeoutMs = opts.timeoutMs ?? 10_000;
  let lastStatus = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: rawBody,
        signal: controller.signal,
      });
      lastStatus = response.status;
      if (response.ok) {
        return { ok: true, status: response.status, attempts: attempt };
      }
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        return { ok: false, status: response.status, attempts: attempt };
      }
    } catch {
      lastStatus = 0;
    } finally {
      clearTimeout(timer);
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** (attempt - 1)));
    }
  }

  return { ok: false, status: lastStatus, attempts: maxAttempts };
}
