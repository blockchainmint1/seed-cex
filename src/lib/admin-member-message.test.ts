import { describe, expect, test } from "bun:test";
import { memberMessageSchema, messageChannelProblem, messageAuditKey } from "./admin-member-message";

const input = { userId: "425f4aa7-9f22-4eca-86e0-c9e61a093ef2", requestId: "4dd63fce-5bc1-48c6-a36c-8e079949936f", channel: "email", subject: "Swap help", message: "Please check My swaps." };
describe("admin member contact", () => {
  test("email requires a confirmed contact address", () => {
    expect(messageChannelProblem("email", { email: null, telegram: true })).not.toBeNull();
    expect(messageChannelProblem("email", { email: "member@example.com", telegram: false })).toBeNull();
  });
  test("Telegram requires a verified chat", () => {
    expect(messageChannelProblem("telegram", { email: "member@example.com", telegram: false })).not.toBeNull();
    expect(messageChannelProblem("telegram", { email: null, telegram: true })).toBeNull();
  });
  test("recipient overrides and unknown channels are refused", () => {
    expect(memberMessageSchema.safeParse({ ...input, email: "other@example.com" }).success).toBe(false);
    expect(memberMessageSchema.safeParse({ ...input, channel: "sms" }).success).toBe(false);
  });
  test("subject cannot contain header newlines", () => expect(memberMessageSchema.safeParse({ ...input, subject: "Hi\r\nBcc: other@example.com" }).success).toBe(false));
  test("blank message is refused", () => expect(memberMessageSchema.safeParse({ ...input, message: "  " }).success).toBe(false));
  test("request identifiers are validated", () => expect(memberMessageSchema.safeParse({ ...input, requestId: "anything" }).success).toBe(false));
  test("dedupe records which admin initiated the request", () => {
    expect(messageAuditKey(input.userId, input.requestId)).toBe(`${input.userId}:${input.requestId}`);
    expect(messageAuditKey(input.requestId, input.requestId)).not.toBe(messageAuditKey(input.userId, input.requestId));
  });
});