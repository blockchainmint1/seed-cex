import { describe, expect, test } from "bun:test";
import { approvalFailureAlert } from "./approval-alert";

const base = { id: "39be8229-0000-0000-0000-000000000000", purpose: "p2p_release", refId: "aaaaaaaa-1111-0000-0000-000000000000", userId: "bbbbbbbb-2222-0000-0000-000000000000", asset: "TSD", amount: 19.64, error: "Invalid capacity reservation", txid: null };

describe("team alert for a failed approved send (audit RF1)", () => {
  test("names the purpose, amount, short references and the error, and says no transaction was saved", () => {
    const t = approvalFailureAlert(base);
    expect(t).toContain("P2P release · 19.64 TSD");
    expect(t).toContain("Request 39be8229 · ref aaaaaaaa · member bbbbbbbb");
    expect(t).toContain("Invalid capacity reservation");
    expect(t).toContain("No transaction id was saved.");
  });
  test("a saved transaction id tells the team to check the network before any retry", () => {
    const t = approvalFailureAlert({ ...base, txid: "ebf670cb1234567890abcdef" });
    expect(t).toContain("ebf670cb12345678…");
    expect(t).toContain("Check the network before anything is retried.");
    expect(t).not.toContain("No transaction id was saved.");
  });
  test("error text can't inject Telegram markup and never carries full ids", () => {
    const t = approvalFailureAlert({ ...base, error: "<b>x</b> & more" });
    expect(t).toContain("&lt;b&gt;x&lt;/b&gt; &amp; more");
    expect(t).not.toContain(base.id);
    expect(t).not.toContain(base.userId);
  });
  test("an unknown purpose is shown as recorded", () => {
    expect(approvalFailureAlert({ ...base, purpose: "new_kind", asset: null, amount: null })).toContain("\nnew_kind\n");
  });
});
