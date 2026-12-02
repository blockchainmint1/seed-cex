import { expect, test } from "bun:test";
import { delegateMessage } from "./hme-link.server";
import { MOVE_LINK_LINE } from "./move-link-rules";

const base = { domain: "seeds.honest.money", challenge: "c1", mode: "access" as const, paths: ["m/0"], payloadSha: "ab" };

test("a move signs Move-Link then Move-To right after Payload-SHA256", () => {
  const m = delegateMessage({ ...base, moveLink: true, moveTo: "b***@gmail.com" });
  expect(m).toContain(`Payload-SHA256: ab\nMove-Link: ${MOVE_LINK_LINE}\nMove-To: b***@gmail.com\n\n`);
});
test("a plain link carries neither line", () => {
  const m = delegateMessage({ ...base, moveTo: "b***@gmail.com" });
  expect(m).not.toContain("Move-");
});
