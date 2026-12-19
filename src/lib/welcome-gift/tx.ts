import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { concat, hash160 } from "@/lib/pockets/encode";
import { NODE_DUST_FLOOR_UNITS } from "@/lib/utxo/dust";
import { addressToScript, estimateVBytes, parseRawTx, p2pkhScript, type Utxo } from "@/lib/txc/tx.server";
import { legacySighash, serializeTx, type Tx } from "@/lib/lock/script";
import { feeCapProblem } from "@/lib/utxo/fee-cap";
import { WELCOME_GIFT_SATS } from "./rules";

export type GiftPlan = { tx: Tx; inputs: Utxo[]; feeSats: number; unsignedHex: string; ownScript: Uint8Array };
export type DigestSigner = { publicKey: Uint8Array; sign(digest: Uint8Array): Promise<Uint8Array> };

/** Use the existing audited legacy serializer/digest and fee cap; no member key is involved. */
export function planGift(p: { publicKey: Uint8Array; from: string; to: string; utxos: Utxo[]; feeRate: number }): GiftPlan {
  if (p.from === p.to) throw new Error("The gift cannot be sent to its funding wallet.");
  const ownScript = p2pkhScript(hash160(p.publicKey));
  if (bytesToHex(addressToScript(p.from)) !== bytesToHex(ownScript)) throw new Error("The gift signing key does not match the funding wallet.");
  const recipient = addressToScript(p.to);
  if (!Number.isFinite(p.feeRate) || p.feeRate <= 0) throw new Error("Could not determine the gift network fee.");
  const feeRate = Math.max(1, Math.ceil(p.feeRate));
  const coins = [...p.utxos].filter((u) => (u.height ?? 0) > 0).sort((a, b) => b.amount - a.amount);
  const inputs: Utxo[] = [];
  const seen = new Set<string>();
  let total = 0;
  let feeSats = 0;
  for (const u of coins) {
    const sats = Math.round(u.amount * 1e8);
    if (!/^[0-9a-f]{64}$/.test(u.txid) || !Number.isSafeInteger(u.vout) || u.vout < 0 || !Number.isSafeInteger(sats) || sats <= 0 || u.scriptPubKey.toLowerCase() !== bytesToHex(ownScript)) throw new Error("Gift funding input could not be verified.");
    const key = `${u.txid}:${u.vout}`;
    if (seen.has(key)) throw new Error("Duplicate gift funding input.");
    seen.add(key);
    inputs.push(u); total += sats;
    if (inputs.length > 20 || !Number.isSafeInteger(total)) throw new Error("Gift funding needs manual review.");
    feeSats = estimateVBytes(inputs.length, 2) * feeRate;
    if (total >= WELCOME_GIFT_SATS + feeSats) break;
  }
  if (!inputs.length || total < WELCOME_GIFT_SATS + feeSats) throw new Error("The dedicated gift wallet needs more confirmed TXC.");
  let change = total - WELCOME_GIFT_SATS - feeSats;
  if (change < NODE_DUST_FLOOR_UNITS.txc) { feeSats += change; change = 0; } // audit DN2: the node refuses smaller change
  const problem = feeCapProblem("txc", feeSats);
  if (problem) throw new Error(problem);
  const tx: Tx = {
    version: 2, locktime: 0,
    inputs: inputs.map((u) => ({ txid: u.txid, vout: u.vout, sequence: 0xffffffff })),
    outputs: [{ value: BigInt(WELCOME_GIFT_SATS), script: recipient }, ...(change ? [{ value: BigInt(change), script: ownScript }] : [])],
  };
  return { tx, inputs, feeSats, unsignedHex: bytesToHex(serializeTx(tx)), ownScript };
}

/** Verify every KMS signature before assembling any broadcastable transaction. */
export async function signGift(plan: GiftPlan, signer: DigestSigner): Promise<{ hex: string; txid: string }> {
  if (bytesToHex(p2pkhScript(hash160(signer.publicKey))) !== bytesToHex(plan.ownScript)) throw new Error("Gift signer changed.");
  const inputs: Tx["inputs"] = [];
  for (const [index, input] of plan.tx.inputs.entries()) {
    const digest = legacySighash(plan.tx, index, plan.ownScript);
    const signature = await signer.sign(digest);
    if (!secp256k1.verify(signature, digest, signer.publicKey, { prehash: false, format: "der", lowS: true })) throw new Error("Gift signature did not verify.");
    const withType = concat(signature, Uint8Array.of(1));
    inputs.push({ ...input, scriptSig: concat(Uint8Array.of(withType.length), withType, Uint8Array.of(signer.publicKey.length), signer.publicKey) });
  }
  const raw = serializeTx({ ...plan.tx, inputs });
  return { hex: bytesToHex(raw), txid: bytesToHex(sha256(sha256(raw)).reverse()) };
}

/** A saved transaction may only be re-broadcast verbatim, never rebuilt after a timeout. */
export function giftEvidenceMatches(unsignedHex: string, rawHex: string, expectedTxid: string): boolean {
  try {
    const parsed = parseRawTx(rawHex);
    const tx: Tx = { ...parsed, inputs: parsed.inputs.map((i) => ({ ...i })) };
    const id = bytesToHex(sha256(sha256(hexToBytes(rawHex))).reverse());
    return id === expectedTxid && bytesToHex(serializeTx(tx)) === unsignedHex;
  } catch { return false; }
}