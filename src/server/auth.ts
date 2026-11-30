import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";

function safeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf-8");
  const bufB = Buffer.from(b, "utf-8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function verifyApiKey(
  req: IncomingMessage,
  expectedApiKey: string,
): boolean {
  if (!expectedApiKey) return true;
  const auth = req.headers.authorization;
  if (!auth) return false;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  return safeEquals(match[1].trim(), expectedApiKey);
}

export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!secret) return true;
  if (!signatureHeader) return false;
  const provided = signatureHeader.trim().replace(/^sha256=/i, "");
  const expected = createHmac("sha256", secret)
    .update(rawBody, "utf-8")
    .digest("hex");
  return safeEquals(provided, expected);
}
