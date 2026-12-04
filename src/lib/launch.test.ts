import { describe, expect, test } from "bun:test";
import { LAUNCH_UTC, timeLeft } from "./launch";

const START = "2026-11-30T23:00:00Z"; // first Ignite class, 5:00 PM CST

describe("launch countdown", () => {
  test("full launch is midnight UTC at the start of January 1, 2027", () =>
    expect(LAUNCH_UTC).toBe("2027-01-01T00:00:00Z"));
  test("counts down from live beta to full launch, not the first class", () =>
    expect(timeLeft(Date.parse("2026-12-04T14:22:00Z"), LAUNCH_UTC)).toEqual({ days: 27, hours: 9, minutes: 38, done: false }));
  test("full-launch countdown reaches zero at midnight and stays there", () => {
    expect(timeLeft(Date.parse("2027-01-01T00:00:00Z"), LAUNCH_UTC)).toEqual({ days: 0, hours: 0, minutes: 0, done: true });
    expect(timeLeft(Date.parse("2027-01-02T00:00:00Z"), LAUNCH_UTC)).toEqual({ days: 0, hours: 0, minutes: 0, done: true });
  });
  test("counts days, hours and minutes to the first class", () =>
    expect(timeLeft(new Date("2026-11-18T20:16:00Z").getTime(), START)).toEqual({ days: 12, hours: 2, minutes: 44, done: false }));
  test("stops at zero once the class has started", () =>
    expect(timeLeft(new Date("2026-12-01T00:00:00Z").getTime(), START)).toEqual({ days: 0, hours: 0, minutes: 0, done: true }));
});
