type Evidence = { txid: string; raw?: string; chain: string; from: string; nonce?: number };
type EvidencePatch = { release_txid: string; sent_at: string; sent_network: string; sent_raw: string; sent_from: string; sent_nonce: number | null };
type Writer = (id: string, claim: string, patch: EvidencePatch) => Promise<boolean>;

const write: Writer = async (id, claim, patch) => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.from("escrows").update(patch)
    .eq("id", id).eq("claimed_at", claim).is("release_txid", null).select("id");
  return !error && !!data?.length;
};

/** Commit a signed transaction, not a completed payment. Its claim can never be reused. */
export async function saveSignedEscrow(escrowId: string, claimedAt: string, r: Evidence, writer: Writer = write) {
  if (!r.raw) throw new Error("The signed payment couldn't be saved. Nothing was sent.");
  const saved = await writer(escrowId, claimedAt, {
    release_txid: r.txid, sent_at: new Date().toISOString(), sent_network: r.chain,
    sent_raw: r.raw, sent_from: r.from, sent_nonce: r.nonce ?? null,
  });
  if (!saved) throw new Error("Couldn't save the signed payment. Nothing was sent.");
}