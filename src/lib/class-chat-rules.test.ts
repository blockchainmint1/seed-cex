import { describe, expect, test } from "bun:test";
import { canPostChat, chatAccess, chatDay, chatDayStarts, cleanChatBody } from "./class-chat-rules";

describe("class chat", () => {
  test("only confirmed students and admins can read", () => {
    expect(chatAccess(false, false)).toBe(false);
    expect(chatAccess(true, false)).toBe(true);
    expect(chatAccess(false, true)).toBe(true);
  });
  test("muted students and admins-only mode block students, not the team", () => {
    expect(canPostChat({ access: true, teamBadge: false, muted: true, adminsOnly: false })).toBe(false);
    expect(canPostChat({ access: true, teamBadge: false, muted: false, adminsOnly: true })).toBe(false);
    expect(canPostChat({ access: true, teamBadge: true, muted: false, adminsOnly: true })).toBe(true);
    expect(canPostChat({ access: false, teamBadge: false, muted: false, adminsOnly: false })).toBe(false);
  });
  test("empty, hidden-character and over-long messages are refused", () => {
    expect(cleanChatBody("   ")).toBeNull();
    expect(cleanChatBody("\u202Ehi\u200B")).toBe("hi");
    expect(cleanChatBody("a".repeat(1001))).toBeNull();
    expect(cleanChatBody("a\n\n\n\nb")).toBe("a\n\nb");
  });
});

import { DEFAULT_CHAT_PREFS, chatKind, wantsOnTelegram } from "./class-chat-rules";
describe("class chat on Telegram", () => {
  test("by default students get announcements only", () => {
    expect(wantsOnTelegram(DEFAULT_CHAT_PREFS, "announcement")).toBe(true);
    expect(wantsOnTelegram(DEFAULT_CHAT_PREFS, "team")).toBe(false);
    expect(wantsOnTelegram(DEFAULT_CHAT_PREFS, "student")).toBe(false);
  });
  test("each choice is honoured; team messages include announcements", () => {
    const team = { announcements: false, team: true, students: false };
    expect(wantsOnTelegram(team, "announcement")).toBe(true);
    expect(wantsOnTelegram(team, "student")).toBe(false);
    expect(wantsOnTelegram({ announcements: false, team: false, students: true }, "student")).toBe(true);
    expect(wantsOnTelegram({ announcements: false, team: false, students: false }, "announcement")).toBe(false);
  });
  test("team posts in announcements-only mode are announcements", () => {
    expect(chatKind(true, true)).toBe("announcement");
    expect(chatKind(true, false)).toBe("team");
    expect(chatKind(false, true)).toBe("student");
  });
});

import { chatDisplayName, looksLikeStaffName } from "./class-chat-rules";
describe("fake staff names", () => {
  test("staff-looking student names show as Student", () => {
    for (const n of ["Seeds Team ✅", "S e e d s", "5EED5 support", "Admin", "Mod Jim", "s\u200Beeds"]) expect(chatDisplayName(n, false)).toBe("Student");
  });
  test("normal names pass, and the real team keeps its name", () => {
    expect(chatDisplayName("Jennifer", false)).toBe("Jennifer");
    expect(chatDisplayName("Edmond", false)).toBe("Edmond");
    expect(chatDisplayName("Bobby", true)).toBe("Bobby");
    expect(looksLikeStaffName("Matt Sistrunk")).toBe(false);
    expect(looksLikeStaffName("TeamLakeman")).toBe(false);
    expect(looksLikeStaffName("Jeff Seed")).toBe(false);
  });
});

describe("class chat date lines", () => {
  test("formats the local calendar day as YYYY-MM-DD", () => {
    expect(chatDay("2026-12-18T15:43:00.000Z", "UTC")).toBe("2026-12-18");
    expect(chatDay("2026-12-18T02:30:00.000Z", "America/Sao_Paulo")).toBe("2026-12-17");
  });

  test("starts one line at the first message and only when the local day changes", () => {
    const zone = "America/Sao_Paulo";
    expect(chatDayStarts("2026-12-18T12:00:00.000Z", undefined, zone)).toBe(true);
    expect(chatDayStarts("2026-12-18T13:00:00.000Z", "2026-12-18T12:00:00.000Z", zone)).toBe(false);
    expect(chatDayStarts("2026-12-19T03:30:00.000Z", "2026-12-19T02:00:00.000Z", zone)).toBe(true);
  });
});
