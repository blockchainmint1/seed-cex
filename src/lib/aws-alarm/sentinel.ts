/**
 * HME Sentinel cutoff notices → Seeds team messages. Pure rules, tested in sentinel.test.ts.
 *
 * Sentinel runs in the AWS account that holds Seeds' KMS keys. On a tripwire it disables the
 * keys and the AWS login itself; Seeds is only told. A notice arrives on the same SNS topic as
 * the CloudWatch alarms and is checked by the same signature rules before it reaches this file.
 * Nothing here changes a setting, a key, an order or a link: it only words the alert.
 */

export type SentinelNotice =
  | { type: "sentinel.sever"; id: string; at: string; deadline: string }
  | { type: "sentinel.destroy"; id: string; at: string; eraseAfter: string };

const ID = /^[0-9a-f]{6,32}$/;
const instant = (v: unknown): string | null =>
  typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null;

/** A notice for Seeds, or null. Notices for any other application are not ours to act on. */
export function parseSentinelNotice(message: string): SentinelNotice | null {
  let n: Record<string, unknown>;
  try { n = JSON.parse(message) as Record<string, unknown>; } catch { return null; }
  if (!n || typeof n !== "object" || n["app"] !== "seeds") return null;
  const id = typeof n["id"] === "string" && ID.test(n["id"]) ? n["id"] : null;
  const at = instant(n["at"]);
  if (!id || !at) return null;
  if (n["type"] === "sentinel.sever") {
    const deadline = instant(n["deadline"]);
    return deadline ? { type: "sentinel.sever", id, at, deadline } : null;
  }
  if (n["type"] === "sentinel.destroy") {
    const eraseAfter = instant(n["eraseAfter"]);
    return eraseAfter ? { type: "sentinel.destroy", id, at, eraseAfter } : null;
  }
  return null;
}

const utc = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

/** Telegram text for a Sentinel notice; null when the message isn't one. */
export function sentinelText(message: string): string | null {
  const n = parseSentinelNotice(message);
  if (!n) return null;
  if (n.type === "sentinel.sever") {
    return `🚨 <b>HME Sentinel cut Seeds off from its AWS keys</b>\n` +
      `Cutoff <code>${n.id}</code> at ${utc(n.at)}.\n\n` +
      `Sends, swaps, settlements and HME Vault sign-ins that need a key are stopped now. Members' coins stay in their wallets.\n\n` +
      `Unless the all-clear for this cutoff is given in AWS before <b>${utc(n.deadline)}</b>, the pocket key is destroyed and every member must re-link.`;
  }
  return `🛑 <b>HME Sentinel: no all-clear for cutoff <code>${n.id}</code></b>\n` +
    `The pocket key was scheduled for deletion at ${utc(n.at)}. Seeds can no longer open any member's trading key.\n\n` +
    `Open orders cannot settle and every member must re-link. Their coins stay in their wallets.\n` +
    `Seeds' sealed copies may be erased after ${utc(n.eraseAfter)}; until the deletion completes, an AWS administrator can still cancel it.`;
}
