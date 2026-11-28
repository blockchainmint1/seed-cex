import { expect, test } from "bun:test";
import { pocketsFromMnemonic, receivePrivateKey } from "./derive";
import { moneroAddressFromSeedKey } from "./monero";

const words = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const expected = "4A4meFan68GQTKM2GJemCwBkfbVP2UsH2ZLPxWKquxhF93ruBpNL3PjSQzkKWFX5ELS8P4MKc4DVqb5sDFuswXJFCRuGsea";

test("Monero spend-key ownership matches the existing pocket-1106 reference address", () => {
  const raw = pocketsFromMnemonic(words, { account: 1106, coins: ["XMR"] }).xprvs.XMR;
  if (!raw) throw new Error("Missing test key");
  const spend = receivePrivateKey("XMR", raw);
  const copy = spend.slice();
  try {
    expect(moneroAddressFromSeedKey(spend)).toBe(expected);
    expect(spend).toEqual(copy);
  } finally { spend.fill(0); copy.fill(0); }
});

test("Monero ownership refuses a different pocket's spend key", () => {
  const raw = pocketsFromMnemonic(words, { account: 1107, coins: ["XMR"] }).xprvs.XMR;
  if (!raw) throw new Error("Missing test key");
  const spend = receivePrivateKey("XMR", raw);
  try { expect(moneroAddressFromSeedKey(spend)).not.toBe(expected); }
  finally { spend.fill(0); }
});

test("Malformed or zero Monero spend keys cannot produce an ownership address", () => {
  expect(() => moneroAddressFromSeedKey(new Uint8Array(31))).toThrow();
  expect(() => moneroAddressFromSeedKey(new Uint8Array(32))).toThrow();
});