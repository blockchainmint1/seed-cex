/**
 * Per-visitor rate limiting for public endpoints. The connection address is hashed
 * (never stored) and counted in api_rate_buckets, which keeps only the last ten minutes.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { clientIpFrom, minuteWindow, withinLimit } from "./ip-rate";

export const TOO_MANY = "Too many requests from your connection. Wait a minute and try again.";

async function visitorKey(bucket: string, ip: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`seeds-rate|${bucket}|${ip}`)));
  return `${bucket}:${Array.from(d.slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export function requestIp(headers: Headers): string {
  return clientIpFrom(headers, process.env["SEEDS_CLIENT_IP_HEADER"], ["cf-connecting-ip", "x-real-ip", "x-forwarded-for"]) ?? "unknown";
}

/** Existing callers fail open; paid research explicitly opts into fail-closed counting. */
export async function ipAllowed(bucket: string, headers: Headers, perMinute: number, failClosed = false): Promise<boolean> {
  try {
    if (failClosed && requestIp(headers) === "unknown") return false;
    const { data, error } = await supabaseAdmin.rpc("api_bump_rate", {
      _key: await visitorKey(bucket, requestIp(headers)), _weight: 1, _window: minuteWindow(Date.now()),
    });
    if (error) return !failClosed;
    if (failClosed && (typeof data !== "number" || !Number.isInteger(data) || data < 1)) return false;
    return withinLimit(Number(data), perMinute);
  } catch {
    return !failClosed;
  }
}

/** For server functions: throw TOO_MANY when the caller's connection is over the limit. */
export async function requireIpAllowance(bucket: string, perMinute: number, failClosed = false): Promise<void> {
  const { getRequest } = await import("@tanstack/react-start/server");
  const req = getRequest();
  if (!req?.headers) {
    if (failClosed) throw new Error(TOO_MANY);
    return;
  }
  if (!(await ipAllowed(bucket, req.headers, perMinute, failClosed))) throw new Error(TOO_MANY);
}
