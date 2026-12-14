/**
 * Shared money-movement guards (security audit C2, H2, H6).
 *
 * - `spendWithin` reserves the amount against an authorization's cumulative
 *   cap in one SQL statement before any key is decrypted, and gives it back if
 *   the send fails.
 * - `claimLeg` atomically claims a settlement leg so two callers can never
 *   both broadcast it; the claim is dropped again if the send fails.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export async function spendWithin<T>(
  userId: string,
  chain: string,
  asset: string,
  amount: number,
  send: () => Promise<T>,
  committed: () => boolean = () => false,
): Promise<T> {
  const { data: id, error } = await supabaseAdmin.rpc("reserve_delegation_spend", {
    _user_id: userId,
    _chain: chain,
    _asset: asset,
    _amount: amount,
  });
  if (error) throw new Error(error.message);
  if (!id) {
    throw new Error(
      `This would take the ${asset} authorization past its total limit. Authorize a higher amount to continue.`,
    );
  }
  try {
    return await send();
  } catch (e) {
    if (!committed()) await supabaseAdmin.rpc("release_delegation_spend", { _id: id as string, _amount: amount });
    throw e;
  }
}

/** Claim a leg for broadcasting. Throws when another caller already holds it. */
export async function claimLeg(escrowId: string): Promise<(() => Promise<void>) & { claimedAt: string }> {
  // The RPC locks the parent trade before the escrow and rejects terminal/disputed trades.
  const claimedAt = new Date().toISOString();
  // Installed with the reviewed QA-0121 migration; generated function types update then.
  const { data, error } = await supabaseAdmin.rpc("claim_escrow_for_send" as never, { _escrow: escrowId, _claim: claimedAt } as never);
  if (error) throw new Error(error.message);
  if (data !== true) throw new Error("This leg is already being sent or the trade is no longer settling");
  return Object.assign(async () => {
    await supabaseAdmin.from("escrows").update({ claimed_at: null }).eq("id", escrowId).eq("claimed_at", claimedAt).is("release_txid", null);
  }, { claimedAt });
}

export { assertDeliverer } from "./leg-roles";
