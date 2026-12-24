import { describe, expect, test } from "bun:test";
import { parseSentinelNotice, sentinelText } from "./sentinel";
import { alarmText } from "./sns";

const sever = { type: "sentinel.sever", app: "seeds", id: "a1b2c3d4e5f6", at: "2027-01-01T00:00:00.000Z", deadline: "2027-01-01T00:15:00.000Z" };
const destroy = { type: "sentinel.destroy", app: "seeds", id: "a1b2c3d4e5f6", at: "2027-01-01T00:15:00.000Z", eraseAfter: "2027-01-02T00:15:00.000Z" };
const j = (o: unknown) => JSON.stringify(o);

describe("HME Sentinel notices", () => {
  test("a sever notice names the cutoff and the deadline", () => {
    const t = sentinelText(j(sever))!;
    expect(t).toContain("a1b2c3d4e5f6");
    expect(t).toContain("2027-01-01 00:15 UTC");
    expect(t).toContain("coins stay in their wallets");
  });

  test("a destroy notice says members must re-link and when copies may be erased", () => {
    const t = sentinelText(j(destroy))!;
    expect(t).toContain("no all-clear");
    expect(t).toContain("re-link");
    expect(t).toContain("2027-01-02 00:15 UTC");
  });

  test("only notices for Seeds, complete and well-formed, are read", () => {
    expect(parseSentinelNotice(j({ ...sever, app: "tsd" }))).toBeNull();
    expect(parseSentinelNotice(j({ ...sever, id: "<b>x</b>" }))).toBeNull();
    expect(parseSentinelNotice(j({ ...sever, id: "A1B2C3" }))).toBeNull();
    expect(parseSentinelNotice(j({ ...sever, deadline: "soon" }))).toBeNull();
    expect(parseSentinelNotice(j({ ...sever, deadline: undefined }))).toBeNull();
    expect(parseSentinelNotice(j({ ...destroy, eraseAfter: 5 }))).toBeNull();
    expect(parseSentinelNotice(j({ ...sever, type: "sentinel.all-clear" }))).toBeNull();
    expect(parseSentinelNotice("not json")).toBeNull();
    expect(parseSentinelNotice("null")).toBeNull();
  });

  test("times are re-formatted, never echoed, so a notice cannot inject markup", () => {
    const t = sentinelText(j({ ...sever, deadline: "2027-01-01T00:15:00Z" }))!;
    expect(t).toContain("2027-01-01 00:15 UTC");
    expect(t).not.toContain("00:15:00Z");
  });

  test("a notice is not a CloudWatch alarm, and an alarm is not a notice", () => {
    expect(alarmText(j(sever))).toBeNull();
    expect(sentinelText(j({ AlarmName: "x", NewStateValue: "ALARM" }))).toBeNull();
  });
});
