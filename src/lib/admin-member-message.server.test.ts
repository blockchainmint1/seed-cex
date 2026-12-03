import { describe, expect, test } from "bun:test";
import { sendMemberMessage, type MemberMessageIO } from "./admin-member-message.server";
const input = { userId: "425f4aa7-9f22-4eca-86e0-c9e61a093ef2", requestId: "4dd63fce-5bc1-48c6-a36c-8e079949936f", channel: "email" as const, subject: "Swap help", message: "Please check My swaps." };
function fixture() {
  const state = { sends: 0, claims: 0, claim: "ok" as "ok" | "duplicate" | "cap", claimError: false, fails: false, configured: true, actor: "", target: "", email: "member@example.com" as string | null, telegram: true };
  const io: MemberMessageIO = {
    contact: async (id) => { state.target = id; return { email: state.email, telegram: state.telegram, chatId: "12345" }; },
    configured: async () => state.configured,
    claim: async (actor) => { state.actor = actor; state.claims++; if (state.claimError) throw new Error("Nothing was sent"); return state.claim; },
    deliver: async () => { state.sends++; if (state.fails) throw new Error("timeout"); },
  };
  return { state, io };
}
describe("member message delivery", () => {
  test("email uses saved member contact and records the initiating admin", async () => {
    const { state, io } = fixture();
    expect(await sendMemberMessage("admin-id", input, io)).toEqual({ accepted: true, channel: "email" });
    expect(state.target).toBe(input.userId); expect(state.actor).toBe("admin-id"); expect(state.sends).toBe(1);
  });
  test("duplicate request never calls the provider", async () => {
    const { state, io } = fixture(); state.claim = "duplicate";
    await expect(sendMemberMessage("admin-id", input, io)).rejects.toThrow("already attempted"); expect(state.sends).toBe(0);
  });
  test("daily cap stops delivery", async () => {
    const { state, io } = fixture(); state.claim = "cap";
    await expect(sendMemberMessage("admin-id", input, io)).rejects.toThrow("Daily limit reached: 20"); expect(state.sends).toBe(0);
  });
  test("audit failure prevents delivery", async () => {
    const { state, io } = fixture(); state.claimError = true;
    await expect(sendMemberMessage("admin-id", input, io)).rejects.toThrow("Nothing was sent"); expect(state.sends).toBe(0);
  });
  test("missing confirmed email prevents even claiming a send", async () => {
    const { state, io } = fixture(); state.email = null;
    await expect(sendMemberMessage("admin-id", input, io)).rejects.toThrow("no confirmed contact email"); expect(state.sends).toBe(0); expect(state.claims).toBe(0);
  });
  test("unverified Telegram prevents delivery", async () => {
    const { state, io } = fixture(); state.telegram = false;
    await expect(sendMemberMessage("admin-id", { ...input, channel: "telegram" }, io)).rejects.toThrow("verified Telegram"); expect(state.sends).toBe(0);
  });
  test("uncertain provider delivery is never retried", async () => {
    const { state, io } = fixture(); state.fails = true;
    await expect(sendMemberMessage("admin-id", input, io)).rejects.toThrow("Delivery could not be confirmed"); expect(state.sends).toBe(1); expect(state.claims).toBe(1);
  });
  test("unconfigured service prevents claiming and delivery", async () => {
    const { state, io } = fixture(); state.configured = false;
    await expect(sendMemberMessage("admin-id", input, io)).rejects.toThrow("not configured"); expect(state.sends).toBe(0); expect(state.claims).toBe(0);
  });
});
