/** Class chat rules (pure, tested). Who may read/post and what a message may contain. */
export const CHAT_MAX_LEN = 1000;
export const CHAT_PAGE = 100;

/** Trim, drop control characters, cap blank lines; null when empty or too long. */
export function cleanChatBody(raw: string): string | null {
  const s = raw
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!s || s.length > CHAT_MAX_LEN) return null;
  return s;
}

/** Read access: a confirmed seat in this class, or a Seeds admin. */
export function chatAccess(registered: boolean, isAdmin: boolean): boolean {
  return registered || isAdmin;
}

/** Posting: admins (unlocked) always; students unless muted or the room is admins-only. */
export function canPostChat(s: { access: boolean; teamBadge: boolean; muted: boolean; adminsOnly: boolean }): boolean {
  if (!s.access) return false;
  if (s.teamBadge) return true;
  return !s.muted && !s.adminsOnly;
}

export const POST_REFUSALS: Record<string, string> = {
  muted: "You've been muted in this class chat. Message the Seeds team if you think that's a mistake.",
  admins_only: "The chat is in announcements-only mode right now.",
  slow: "Slow down a little — wait a few seconds and send again.",
};

export type ChatTelegramPrefs = { announcements: boolean; team: boolean; students: boolean };
export const DEFAULT_CHAT_PREFS: ChatTelegramPrefs = { announcements: true, team: false, students: false };
export type ChatKind = "announcement" | "team" | "student";

/** What kind of message this is for Telegram: team posts in announcements-only mode, and pins, are announcements. */
export function chatKind(team: boolean, adminsOnly: boolean): ChatKind {
  return team ? (adminsOnly ? "announcement" : "team") : "student";
}

/** Does this student want this kind of message on Telegram? Choosing team messages includes announcements. */
export function wantsOnTelegram(p: ChatTelegramPrefs, kind: ChatKind): boolean {
  if (kind === "student") return p.students;
  if (kind === "team") return p.team;
  return p.announcements || p.team;
}
