import { expect, test } from "bun:test";

test("unreviewed gift callback cannot read records, unlock keys, sign or broadcast", () => {
  const result = Bun.spawnSync(["bun", "-e", `
    import { mock } from "bun:test";
    let calls = 0;
    const forbidden = () => { calls++; throw new Error("Unexpected money-path access"); };
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: forbidden, rpc: forbidden } }));
    mock.module("@/lib/welcome-gift/kms.server", () => ({ giftWalletConfigured: () => true, giftWalletSigner: forbidden }));
    mock.module("@/lib/utxo/io.server", () => ({ broadcastFor: forbidden, confirmationsFor: forbidden, feeRateFor: forbidden, loadUtxosFor: forbidden }));
    mock.module("@/lib/rpc.server", () => ({ rpc: forbidden }));
    const { advanceWelcomeGifts } = await import("./src/lib/welcome-gift/gift.server.ts");
    const result = await advanceWelcomeGifts();
    if (result.state !== "not_ready" || calls !== 0) throw new Error("Gift audit gate failed closed");
  `], { stdout: "pipe", stderr: "pipe" });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});

test("dedicated KMS wallet refuses an alias pointing to an existing Seeds key", () => {
  const result = Bun.spawnSync(["bun", "-e", `
    import { mock } from "bun:test";
    import { base64 } from "@scure/base";
    import { hexToBytes } from "@noble/hashes/utils.js";
    import { secp256k1 } from "@noble/curves/secp256k1.js";
    const key = Uint8Array.from({ length:32 },(_,i)=>i===31?1:0);
    const pub = secp256k1.getPublicKey(key,false);
    const prefix = hexToBytes("3056301006072a8648ce3d020106052b8104000a034200");
    const der = new Uint8Array(prefix.length+pub.length); der.set(prefix);der.set(pub,prefix.length);
    let signs=0;
    const original=await import("./src/lib/lock/kms.server.ts");
    mock.module("@/lib/lock/kms.server",()=>({
      spkiToCompressed:original.spkiToCompressed,toLowSDer:original.toLowSDer,
      kmsCall:async(target)=>{
        if(target==="Sign"){signs++;throw new Error("Unexpected sign");}
        return {PublicKey:base64.encode(der),KeySpec:"ECC_SECG_P256K1",KeyUsage:"SIGN_VERIFY"};
      }
    }));
    process.env["SEEDS_KMS_ACCESS_KEY_ID"]="test";
    process.env["SEEDS_KMS_SECRET_ACCESS_KEY"]="test";
    process.env["SEEDS_KMS_REGION"]="test";
    process.env["SEEDS_GIFT_KMS_KEY_TXC"]="alias/gift";
    process.env["SEEDS_LOCK_KMS_KEY_TXC"]="alias/other-same-key";
    const {giftWalletSigner}=await import("./src/lib/welcome-gift/kms.server.ts");
    let refused=false;
    try {await giftWalletSigner();}catch(error){refused=error.message.includes("must not reuse");}
    if(!refused||signs)throw new Error("Dedicated funding key isolation failed");
  `], { stdout: "pipe", stderr: "pipe" });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});