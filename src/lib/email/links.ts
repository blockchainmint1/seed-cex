/** Signed one-click unsubscribe tokens (HMAC-SHA256 over the user id and list). Pure. */
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base64urlnopad } from "@scure/base";

const enc = new TextEncoder();
/** weekly = profile id; ignite = Ignite interest-list row id; news = email_subscribers row id. */
export const LISTS = ["weekly", "ignite", "news", "coin"] as const;
export type EmailList = (typeof LISTS)[number];

function mac(secret: string, list: EmailList, userId: string): string {
  return base64urlnopad.encode(hmac(sha256, enc.encode(secret), enc.encode(`seeds-unsub:${list}:${userId}`)));
}

export function makeUnsubToken(secret: string, list: EmailList, userId: string): string {
  return `${list}.${userId}.${mac(secret, list, userId)}`;
}

export function readUnsubToken(secret: string, token: string): { list: EmailList; userId: string } | null {
  const [list, userId, sig, extra] = token.split(".");
  if (extra !== undefined || !sig || !(LISTS as readonly string[]).includes(list)) return null;
  if (!/^[0-9a-f-]{36}$/.test(userId)) return null;
  const want = mac(secret, list as EmailList, userId);
  if (want.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0 ? { list: list as EmailList, userId } : null;
}

/*
 * Link tracking for emails an admin sends from Admin → Communication. Each
 * link is replaced by a Seeds address carrying the original link and a
 * signature over (email id, link), so the redirect only ever forwards to a
 * link Seeds itself put in that email — it can't be used as an open redirect.
 */
const dec = new TextDecoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function clickMac(secret: string, messageId: string, url: string): string {
  return base64urlnopad.encode(hmac(sha256, enc.encode(secret), enc.encode(`seeds-click:${messageId}\n${url}`)).slice(0, 16));
}

export function trackedUrl(secret: string, site: string, messageId: string, url: string): string {
  return `${site}/api/public/email/click/${messageId}?u=${base64urlnopad.encode(enc.encode(url))}&s=${clickMac(secret, messageId, url)}`;
}

/** The original link when the id, link and signature all match; otherwise null. */
export function readTrackedUrl(secret: string, messageId: string, u: string, s: string): string | null {
  if (!UUID.test(messageId) || !u || !s || u.length > 4000) return null;
  let url: string;
  try { url = dec.decode(base64urlnopad.decode(u)); } catch { return null; }
  if (!/^https:\/\/[^\s]+$/.test(url)) return null;
  const want = clickMac(secret, messageId, url);
  if (want.length !== s.length) return null;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ s.charCodeAt(i);
  return diff === 0 ? url : null;
}

/** Swaps every https link in the email's HTML for its tracked address, except the ones in `skip` (unsubscribe). */
export function trackLinks(html: string, secret: string, site: string, messageId: string, skip: string[] = []): string {
  return html.replace(/href="(https:\/\/[^"]+)"/g, (whole, raw: string) => {
    const url = raw.replace(/&amp;/g, "&");
    if (skip.includes(url) || url.includes("/api/public/email/")) return whole;
    return `href="${trackedUrl(secret, site, messageId, url).replace(/&/g, "&amp;")}"`;
  });
}
