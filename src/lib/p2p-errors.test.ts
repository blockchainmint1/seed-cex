import { describe, expect, test } from "bun:test";
import { p2pErrorDetails } from "./p2p-errors";

describe("P2P friendly errors", () => {
  test("turns the payment-instructions validation array into useful guidance", () => {
    const error = new Error('[{"code":"custom","message":"Add payment instructions for buyers","path":[]}]');
    expect(p2pErrorDetails(error, "listing")).toEqual({
      title: "Add your payment instructions",
      description: "Tell buyers where and how to pay you — for example, your Zelle email and what to put in the memo. These details are only shown to your buyer.",
      field: "instructions",
    });
  });

  test("never exposes validation JSON or technical codes", () => {
    const error = new Error('[{"code":"too_small","message":"Array must contain at least 1 element(s)","path":["methods"]}]');
    const result = p2pErrorDetails(error, "listing");
    expect(result.title).toBe("Choose a payment method");
    expect(JSON.stringify(result)).not.toContain("too_small");
    expect(JSON.stringify(result)).not.toContain("[{");
  });

  test("explains the listing range without changing its limits", () => {
    const result = p2pErrorDetails(new Error("Max must be at least the min"), "listing");
    expect(result.field).toBe("range");
    expect(result.description).toContain("same as or more than the minimum");
  });

  test("preserves an ordinary safe server explanation", () => {
    const result = p2pErrorDetails(new Error("That handle is taken"), "profile");
    expect(result.title).toBe("That public name is taken");
    expect(result.description).toContain("Choose a different handle");
  });

  test("uses a non-technical fallback for an unreadable failure", () => {
    const result = p2pErrorDetails(new Error('[{"unexpected":"payload"}]'), "listing");
    expect(result.title).toBe("Couldn't save your listing");
    expect(result.description).toContain("Check the current status");
    expect(JSON.stringify(result)).not.toContain("unexpected");
  });

  test("uses action-specific wording for unknown failures", () => {
    expect(p2pErrorDetails(undefined, "availability").title).toBe("Couldn't update your online status");
    expect(p2pErrorDetails(undefined, "trade").description).toContain("Check the current status");
  });
});
