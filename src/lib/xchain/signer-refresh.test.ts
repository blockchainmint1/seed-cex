import { describe, expect, test } from "bun:test";
import { signWithCurrentSigner } from "./signer-refresh";

describe("SG1 signer renewal", () => {
  test("every signature waits for its own ownership renewal", async () => {
    const events: string[] = [];
    for (const name of ["reset", "approval", "deposit"]) {
      const result = await signWithCurrentSigner(
        async () => {
          events.push(`renew:${name}`);
        },
        () => {
          events.push(`sign:${name}`);
          return name;
        },
      );
      expect(result).toBe(name);
    }
    expect(events).toEqual([
      "renew:reset",
      "sign:reset",
      "renew:approval",
      "sign:approval",
      "renew:deposit",
      "sign:deposit",
    ]);
  });

  test("a refused renewal means no signature is created", async () => {
    let signed = false;
    await expect(
      signWithCurrentSigner(
        async () => {
          throw new Error("ownership ended");
        },
        () => {
          signed = true;
          return "bytes";
        },
      ),
    ).rejects.toThrow("ownership ended");
    expect(signed).toBe(false);
  });
});
