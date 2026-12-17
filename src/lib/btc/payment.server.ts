import { hexToBytes, bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";

/** Parse complete legacy/segwit bytes, deriving the non-witness txid and exact spent outpoints. */
export function btcSignedEvidence(hex: string): { txid: string; inputs: Array<{ txid: string; vout: number }> } {
  if (!/^[a-f0-9]+$/i.test(hex) || hex.length % 2 || hex.length > 800000) throw new Error("Invalid Bitcoin signed transaction.");
  const bytes = hexToBytes(hex);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 4;
  const need = (n: number) => { if (p + n > bytes.length) throw new Error("Truncated Bitcoin transaction."); };
  need(2);
  const witness = bytes[p] === 0 && bytes[p + 1] === 1;
  if (witness) p += 2;
  const count = () => {
    need(1); const tag = bytes[p++]!;
    if (tag < 253) return tag;
    const width = tag === 253 ? 2 : tag === 254 ? 4 : 8;
    need(width);
    const n = width === 2 ? view.getUint16(p, true) : width === 4 ? view.getUint32(p, true) : Number(view.getBigUint64(p, true));
    p += width;
    if (!Number.isSafeInteger(n) || n > 400000) throw new Error("Invalid Bitcoin transaction length.");
    return n;
  };
  const inputStart = p;
  const n = count();
  if (!n || n > 5000) throw new Error("Invalid Bitcoin input count.");
  const inputs = [];
  for (let i = 0; i < n; i++) {
    need(36);
    const txid = bytesToHex(bytes.slice(p, p + 32).reverse()); p += 32;
    const vout = view.getUint32(p, true); p += 4;
    const size = count(); need(size + 4); p += size + 4;
    inputs.push({ txid, vout });
  }
  if (new Set(inputs.map((i) => `${i.txid}:${i.vout}`)).size !== n) throw new Error("Duplicate Bitcoin inputs.");
  const outputs = count();
  if (!outputs || outputs > 5000) throw new Error("Invalid Bitcoin output count.");
  for (let i = 0; i < outputs; i++) { need(8); p += 8; const size = count(); need(size); p += size; }
  const outputEnd = p;
  if (witness) for (let i = 0; i < n; i++) { const items = count(); for (let j = 0; j < items; j++) { const size = count(); need(size); p += size; } }
  need(4);
  const lock = bytes.slice(p, p + 4); p += 4;
  if (p !== bytes.length) throw new Error("Trailing Bitcoin transaction data.");
  const stripped = new Uint8Array(4 + outputEnd - inputStart + 4);
  stripped.set(bytes.slice(0, 4)); stripped.set(bytes.slice(inputStart, outputEnd), 4); stripped.set(lock, stripped.length - 4);
  return { txid: bytesToHex(sha256(sha256(stripped)).reverse()), inputs };
}

/** Called by the one shared Bitcoin broadcast function. A competing signature can NEVER be submitted. */
export async function recordBtcPayment(hex: string): Promise<string> {
  const proof = btcSignedEvidence(hex);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc("record_btc_signed_inputs", { _txid: proof.txid, _raw: hex.toLowerCase(), _inputs: proof.inputs });
  if (error || data !== true) throw new Error("Bitcoin inputs could not be reserved for this exact payment. No new payment was submitted.");
  return proof.txid;
}

/** Filter only the CURRENT coin candidates, not lifetime payment history. Every read fails closed. */
export async function unreservedBtcInputs<T extends { txid: string; vout: number }>(rows: T[]): Promise<T[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const blocked = new Set<string>();
  const ids = [...new Set(rows.map((r) => r.txid.toLowerCase()))];
  for (let i = 0; i < ids.length; i += 50) {
    let offset = 0;
    for (;;) {
      const { data, error } = await supabaseAdmin.from("btc_signed_inputs").select("prev_txid,vout").in("prev_txid", ids.slice(i, i + 50))
        .order("prev_txid").order("vout").range(offset, offset + 199);
      if (error || !data) throw new Error("Couldn't check Bitcoin input reservations. Nothing was sent.");
      for (const r of data) blocked.add(`${r.prev_txid}:${r.vout}`);
      if (!data.length) break;
      offset += data.length;
    }
  }
  return rows.filter((r) => !blocked.has(`${r.txid.toLowerCase()}:${r.vout}`));
}
