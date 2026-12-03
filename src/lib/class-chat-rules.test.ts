import { describe, expect, test } from "bun:test";
import { canPostChat, chatAccess, cleanChatBody } from "./class-chat-rules";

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
