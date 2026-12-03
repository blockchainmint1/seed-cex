import { base64 } from "@scure/base";
import { bytesToHex } from "@noble/hashes/utils.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { kmsCall, spkiToCompressed, toLowSDer } from "@/lib/lock/kms.server";
import { GIFT_KEY_SETTING } from "./rules";
import type { DigestSigner } from "./tx";

export function giftWalletConfigured(): boolean {
  return ["SEEDS_KMS_ACCESS_KEY_ID", "SEEDS_KMS_SECRET_ACCESS_KEY", "SEEDS_KMS_REGION", GIFT_KEY_SETTING]
    .every((name) => Boolean(process.env[name]?.trim()));
}

async function publicKeyFor(keyId: string): Promise<Uint8Array> {
  const answer = await kmsCall<{ PublicKey: string; KeySpec: string; KeyUsage: string }>("GetPublicKey", { KeyId: keyId });
  if (answer.KeySpec !== "ECC_SECG_P256K1" || answer.KeyUsage !== "SIGN_VERIFY") throw new Error("The gift wallet requires a separate secp256k1 signing key.");
  return spkiToCompressed(base64.decode(answer.PublicKey));
}

/** Dedicated non-exportable key. Aliases cannot disguise reuse of a lock/ETH funding key. */
export async function giftWalletSigner(): Promise<DigestSigner> {
  const keyId = process.env[GIFT_KEY_SETTING]?.trim();
  if (!giftWalletConfigured() || !keyId) throw new Error("The dedicated TXC gift wallet is not set up.");
  const pub = await publicKeyFor(keyId);
  for (const name of ["SEEDS_LOCK_KMS_KEY_TXC", "SEEDS_LOCK_KMS_KEY_ISK", "SEEDS_GAS_KMS_KEY_ETH"]) {
    const other = process.env[name]?.trim();
    if (!other) continue;
    if (other === keyId || bytesToHex(await publicKeyFor(other)) === bytesToHex(pub)) throw new Error("The gift wallet must not reuse an existing Seeds signing key.");
  }
  return {
    publicKey: pub,
    async sign(digest) {
      if (digest.length !== 32) throw new Error("Invalid gift signing digest.");
      const answer = await kmsCall<{ Signature: string }>("Sign", {
        KeyId: keyId, Message: base64.encode(digest), MessageType: "DIGEST", SigningAlgorithm: "ECDSA_SHA_256",
      });
      const signature = toLowSDer(base64.decode(answer.Signature));
      if (!secp256k1.verify(signature, digest, pub, { prehash: false, format: "der", lowS: true })) throw new Error("Gift wallet signature did not verify.");
      return signature;
    },
  };
}