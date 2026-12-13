import { rpc } from "@/lib/rpc.server";
import { feeCapProblem, omniCarrierFeeSats } from "@/lib/utxo/fee-cap";
import { signRawTxWithKey, type Utxo } from "@/lib/txc/tx.server";
import { omniPath } from "@/lib/omni.server";
import { issuanceDecodeProblem } from "./omni-rules";
import type { TokenTerms } from "./rules";

const CARRIER_MARGIN_TXC = 0.0001;

export type UnsignedIssuance = {
  raw: string;
  payload: string;
  feeSats: number;
  prevScripts: Record<string, string>;
};

/** Build and read back every term before any key is unlocked. */
export async function buildUnsignedIssuance(terms: TokenTerms, issuer: string): Promise<UnsignedIssuance> {
  const { loadUtxosFor } = await import("@/lib/utxo/io.server");
  const utxos = await loadUtxosFor("txc", issuer, { atLeast: 0.02 });
  if (!utxos.length) throw new Error("Your TXC pocket needs a little TXC for the network fee before launching a token.");
  const { feeRateFor } = await import("@/lib/utxo/io.server");
  const { pickCarrierCoins } = await import("@/lib/utxo/carrier-coins");
  const feeRate = await feeRateFor("txc");
  const pick = pickCarrierCoins(utxos, (n) => omniCarrierFeeSats(n, feeRate), Math.round(CARRIER_MARGIN_TXC * 1e8));
  if (!pick.enough) throw new Error(`Your TXC pocket does not have enough for the network fee. Keep at least ${((pick.feeSats / 1e8) + CARRIER_MARGIN_TXC).toFixed(8)} TXC available.`);
  const feeProblem = feeCapProblem("txc", pick.feeSats);
  if (feeProblem) throw new Error(feeProblem);

  const payload = terms.kind === "fixed"
    ? await rpc<string>("txc", "omni_createpayload_issuancefixed", [1, terms.divisible ? 2 : 1, 0, terms.category, terms.subcategory, terms.name, terms.url, terms.data, terms.initialSupply])
    : await rpc<string>("txc", "omni_createpayload_issuancemanaged", [1, terms.divisible ? 2 : 1, 0, terms.category, terms.subcategory, terms.name, terms.url, terms.data]);
  if (!payload || !/^[0-9a-f]+$/i.test(payload)) throw new Error("The Omni node could not build this token. Nothing was sent.");

  let raw = await rpc<string>("txc", "createrawtransaction", [pick.chosen.map((u) => ({ txid: u.txid, vout: u.vout })), []]);
  raw = await rpc<string>("txc", "omni_createrawtx_opreturn", [raw, payload]);
  raw = await rpc<string>("txc", "omni_createrawtx_reference", [raw, issuer]);
  raw = await rpc<string>("txc", "omni_createrawtx_change", [raw, pick.chosen.map((u) => ({ txid: u.txid, vout: u.vout, scriptPubKey: u.scriptPubKey, value: u.amount })), issuer, pick.feeSats / 1e8]);

  type Decoded = { vout: Array<{ value: number }> };
  const plain = await rpc<Decoded>("txc", "decoderawtransaction", [raw]);
  const builtFeeSats = pick.totalSats - plain.vout.reduce((sum, output) => sum + Math.round(output.value * 1e8), 0);
  const builtProblem = feeCapProblem("txc", builtFeeSats);
  if (builtProblem) throw new Error(builtProblem);
  const prevtxs = pick.chosen.map((u) => ({ txid: u.txid, vout: u.vout, scriptPubKey: u.scriptPubKey, value: u.amount }));
  const decoded = await rpc<import("./omni-rules").OmniDecodedAction>("txc", "omni_decodetransaction", [raw, prevtxs], 12_000, await omniPath());
  const mismatch = issuanceDecodeProblem(decoded, terms, issuer);
  if (mismatch) throw new Error(`The token was not created: ${mismatch}.`);

  const prevScripts: Record<string, string> = {};
  for (const u of pick.chosen) prevScripts[`${u.txid}:${u.vout}`] = u.scriptPubKey;
  return { raw, payload, feeSats: builtFeeSats, prevScripts };
}

export async function signIssuance(unsigned: UnsignedIssuance, privateKeyHex: string): Promise<{ txid: string; hex: string }> {
  const signed = signRawTxWithKey(unsigned.raw, privateKeyHex, unsigned.prevScripts);
  const accept = await rpc<Array<{ allowed: boolean; "reject-reason"?: string }>>("txc", "testmempoolaccept", [[signed.hex]]);
  if (accept[0] && !accept[0].allowed) throw new Error(`The node refused this token launch: ${accept[0]["reject-reason"] ?? "unknown reason"}. Nothing was sent.`);
  return signed;
}

export async function broadcastIssuance(hex: string): Promise<string> {
  const txid = await rpc<string>("txc", "sendrawtransaction", [hex]);
  const { recordSeedsBroadcast } = await import("@/lib/utxo/seeds-made.server");
  await recordSeedsBroadcast("txc", txid);
  return txid;
}
