import { isIP } from "node:net";

export interface SsrfCheckOptions {
  allowedHosts?: string[];
  allowPrivateNetwork?: boolean;
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local")
  ) {
    return true;
  }

  const ipVersion = isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split(".").map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 0) return true;
  } else if (ipVersion === 6) {
    if (
      lower === "::1" ||
      lower === "::" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("fe80")
    ) {
      return true;
    }
  }

  return false;
}

function hostMatchesRule(hostname: string, rule: string): boolean {
  const host = hostname.toLowerCase();
  const pattern = rule.trim().toLowerCase();
  if (!pattern) return false;
  if (pattern === "*") return true;
  if (pattern.startsWith("*.")) {
    const suffix = pattern.slice(1); // ".example.com"
    return host.endsWith(suffix) && host.length > suffix.length;
  }
  return host === pattern;
}

export function assertOutboundUrlAllowed(
  rawUrl: string,
  opts: SsrfCheckOptions,
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid outbound URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported outbound protocol: ${parsed.protocol}`);
  }

  const allowedHosts = opts.allowedHosts ?? [];
  if (allowedHosts.length > 0) {
    const matched = allowedHosts.some((rule) =>
      hostMatchesRule(parsed.hostname, rule),
    );
    if (!matched) {
      throw new Error(
        `Outbound host "${parsed.hostname}" is not in allowed hosts list.`,
      );
    }
    return parsed;
  }

  if (!opts.allowPrivateNetwork && isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error(
      `Outbound access to private/loopback host "${parsed.hostname}" is blocked.`,
    );
  }

  return parsed;
}
