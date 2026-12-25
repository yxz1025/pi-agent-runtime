import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";

function safeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf-8");
  const bufB = Buffer.from(b, "utf-8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function extractBearerToken(req: IncomingMessage): string | undefined {
  const auth = req.headers.authorization;
  if (!auth) return undefined;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : undefined;
}

export function verifyApiKey(
  req: IncomingMessage,
  expectedApiKey: string,
): boolean {
  if (!expectedApiKey) return true;
  const token = extractBearerToken(req);
  if (!token) return false;
  return safeEquals(token, expectedApiKey);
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
