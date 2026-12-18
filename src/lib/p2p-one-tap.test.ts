import { describe, expect, test } from "bun:test";
import { oneTapChangeProblem, oneTapText, P2P_ONE_TAP_TTL_MS, pickTelegramFile, receiptTradeChoice, sniffReceipt, TELEGRAM_RECEIPT_MAX_BYTES, ttlWords } from "./p2p-one-tap";

const NOW = Date.parse("2026-12-18T16:00:00Z");
const t = (id: string, status: string, releasedAt: string | null = null) => ({ id, status, releasedAt });

describe("one-tap P2P approval message", () => {
  test("shows the exact money, coins and destination, and warns to check the account first", () => {
    const s = oneTapText({ fiat: 250, method: "Zelle", amount: "250", asset: "TSD", to: "T<addr>", what: "P2P sale · $250.00", tradeUrl: "https://seeds.honest.money/p2p/trade/x" });
    expect(s).toContain("$250.00");
    expect(s).toContain("<b>250 TSD</b>");
    expect(s).toContain("<code>T&lt;addr&gt;</code>");
    expect(s).toContain("Check that the money is really in your account first");
    expect(s).toContain("Nothing moves until you tap");
  });
  test("the button lasts 24 hours and says so in plain words", () => {
    expect(ttlWords(P2P_ONE_TAP_TTL_MS)).toBe("24 hours");
    expect(ttlWords(15 * 60_000)).toBe("15 minutes");
  });
});

describe("payment screenshots sent in Telegram", () => {
  test("only real image or PDF bytes are accepted", () => {
    expect(sniffReceipt(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe("jpg");
    expect(sniffReceipt(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))?.ext).toBe("png");
    expect(sniffReceipt(new TextEncoder().encode("%PDF-1.7"))?.ext).toBe("pdf");
    expect(sniffReceipt(new TextEncoder().encode("<html><script>"))).toBeNull();
    expect(sniffReceipt(new Uint8Array([]))).toBeNull();
  });
  test("takes the largest photo and refuses files over 8 MB", () => {
    expect(pickTelegramFile({ photo: [{ file_id: "s", width: 90 }, { file_id: "l", width: 1280 }] })).toEqual({ fileId: "l" });
    expect(pickTelegramFile({ document: { file_id: "d", file_size: TELEGRAM_RECEIPT_MAX_BYTES + 1 } })).toHaveProperty("problem");
    expect(pickTelegramFile({})).toBeNull();
  });
  test("a reply to a trade's approval message names that trade", () => {
    expect(receiptTradeChoice({ replied: t("a", "paid"), repliedToSomething: true, candidates: [t("a", "paid"), t("b", "paid")], nowMs: NOW })).toEqual({ tradeId: "a" });
  });
  test("without a reply it is accepted only when exactly one trade could be meant", () => {
    expect(receiptTradeChoice({ replied: null, repliedToSomething: false, candidates: [t("a", "paid")], nowMs: NOW })).toEqual({ tradeId: "a" });
    expect(receiptTradeChoice({ replied: null, repliedToSomething: false, candidates: [t("a", "paid"), t("b", "disputed")], nowMs: NOW })).toHaveProperty("problem");
    expect(receiptTradeChoice({ replied: null, repliedToSomething: false, candidates: [], nowMs: NOW })).toHaveProperty("problem");
  });
  test("a reply to some other message never falls back to a guess", () => {
    expect(receiptTradeChoice({ replied: null, repliedToSomething: true, candidates: [t("a", "paid")], nowMs: NOW })).toHaveProperty("problem");
  });
  test("a released trade takes proof for one day, a cancelled one never", () => {
    expect(receiptTradeChoice({ replied: t("a", "released", "2026-12-18T10:00:00Z"), repliedToSomething: true, candidates: [], nowMs: NOW })).toEqual({ tradeId: "a" });
    expect(receiptTradeChoice({ replied: t("a", "released", "2026-12-16T10:00:00Z"), repliedToSomething: true, candidates: [], nowMs: NOW })).toHaveProperty("problem");
    expect(receiptTradeChoice({ replied: t("a", "cancelled"), repliedToSomething: true, candidates: [], nowMs: NOW })).toHaveProperty("problem");
  });
});

describe("the seller's one-tap switch", () => {
  const base = { hasProfile: true, codeFresh: true, telegramReady: true };
  test("switching on needs a fresh authenticator code and Telegram", () => {
    expect(oneTapChangeProblem({ ...base, on: true })).toBeNull();
    expect(oneTapChangeProblem({ ...base, on: true, codeFresh: false })).toContain("6-digit code");
    expect(oneTapChangeProblem({ ...base, on: true, telegramReady: false })).toContain("Connect Telegram");
  });
  test("switching off is always allowed", () => {
    expect(oneTapChangeProblem({ hasProfile: true, codeFresh: false, telegramReady: false, on: false })).toBeNull();
  });
  test("no trader profile, no switch", () => {
    expect(oneTapChangeProblem({ ...base, hasProfile: false, on: true })).not.toBeNull();
  });
});
