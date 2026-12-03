/** A comparable cursor, never readable member or Telegram identifiers (audit CH3). */
export async function chatVersion(raw: string, teamBadge: boolean): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${raw}|${teamBadge ? "t" : "m"}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}