import { createHash } from "node:crypto";
import { bytesToHex } from "@noble/hashes/utils.js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { canonicalTermsForHash, normalizeTokenTerms, type TokenTerms, type TokenTermsInput } from "./rules";
import { buildUnsignedIssuance, broadcastIssuance, signIssuance } from "./omni-issuance.server";
import { launchLostTxDecision, TOKEN_LAUNCH_CLOSED, tokenLaunchOpenTo } from "./launch-rules";

export const TOKEN_LAUNCH_MAX_FEE = 0.01;
type Row = Database["public"]["Tables"]["token_launches"]["Row"];
const clean = (message: string) => message.replace(/^.*?ERROR:\s*/i, "").trim();
const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const capacityFor = (id: string) => ({ kind: "token_launch", id });
const OPEN = ["awaiting_approval", "signing", "sent"];

export function nextLaunchDelayMs(attemptCount: number): number {
  return Math.min(300_000, 5_000 * 2 ** Math.min(Math.max(0, attemptCount), 6));
}

export function tokenLaunchDto(r: Row) {
  return {
    id: r.id, kind: r.kind, name: r.name, category: r.category, subcategory: r.subcategory,
    url: r.url, data: r.data, divisible: r.divisible, initialSupply: r.initial_supply,
    status: r.status, propertyId: r.property_id, txid: r.creation_txid, feeTxc: r.creation_fee_txc,
    error: r.error, createdAt: r.created_at, confirmedAt: r.confirmed_at,
  };
}

export async function tokenStudioContext(userId: string, tester: boolean) {
  const { loadLink } = await import("@/lib/xchain/send.server");
  const [link, profile, launches] = await Promise.all([
    loadLink(userId),
    supabaseAdmin.from("profiles").select("telegram_verified").eq("id", userId).maybeSingle(),
    supabaseAdmin.from("token_launches").select("*").eq("user_id", userId).order("created_at", { ascending: false }).limit(20),
  ]);
  if (launches.error) throw new Error("Could not load your token launches.");
  const { canApproveSends } = await import("@/lib/approval-pin/method.server");
  return {
    tester,
    launchOpen: tokenLaunchOpenTo(tester),
    linked: Boolean(link?.hasKey && link.mode === "access" && link.addresses.TXC),
    issuerAddress: link?.addresses.TXC ?? null,
    approvalReady: profile.data?.telegram_verified === true || await canApproveSends(userId),
    launches: (launches.data ?? []).map(tokenLaunchDto),
  };
}

export async function requestTokenLaunch(userId: string, tester: boolean, input: TokenTermsInput) {
  if (!tokenLaunchOpenTo(tester)) throw new Error(TOKEN_LAUNCH_CLOSED);
  const terms = normalizeTokenTerms(input);
  const { loadLink } = await import("@/lib/xchain/send.server");
  const link = await loadLink(userId);
  if (!link?.hasKey || link.mode !== "access" || !link.addresses.TXC) throw new Error("Link an instant-access TXC trading pocket before launching a token.");
  const issuer = link.addresses.TXC;
  // Prove the node can build and read back these exact terms before asking for a tap.
  await buildUnsignedIssuance(terms, issuer);
  const termsHash = createHash("sha256").update(canonicalTermsForHash(terms)).digest("hex");
  const { data: row, error } = await supabaseAdmin.from("token_launches").insert({
    user_id: userId, link_id: link.id, kind: terms.kind, ecosystem: 1,
    name: terms.name, category: terms.category, subcategory: terms.subcategory, url: terms.url,
    data: terms.data, divisible: terms.divisible, initial_supply: terms.initialSupply,
    terms_hash: termsHash, issuer_address: issuer,
  }).select("*").single();
  if (error || !row) throw new Error(/token_launches_one_open|duplicate/i.test(error?.message ?? "") ? "Finish your current token launch before starting another." : clean(error?.message ?? "Could not save this token launch."));

  try {
    const { requestSendApproval } = await import("@/lib/pocket-send/approvals.server");
    const supply = terms.kind === "fixed" ? `${terms.initialSupply} tokens` : "managed supply, starting at zero";
    const approval = await requestSendApproval({
      userId, linkId: link.id, purpose: "token_launch", refId: row.id, leg: `omni:${terms.kind}`,
      asset: "TXC", amount: TOKEN_LAUNCH_MAX_FEE, from: issuer, to: issuer,
      what: `Create ${terms.name} on Omni Layer`, meta: { termsHash },
      text: `🌱 <b>Approve this token launch?</b>\n<b>${esc(terms.name)}</b>\n${terms.kind === "fixed" ? "Fixed" : "Managed"} supply · ${terms.divisible ? "8 decimals" : "whole units"}\n${esc(supply)}\n${terms.category ? `Category: ${esc(terms.category)}${terms.subcategory ? ` / ${esc(terms.subcategory)}` : ""}\n` : ""}${terms.url ? `Website: ${esc(terms.url)}\n` : ""}${terms.data ? `Data: ${esc(terms.data)}\n` : ""}Issuer: <code>${esc(issuer)}</code>\nNetwork fee: up to ${TOKEN_LAUNCH_MAX_FEE} TXC.\nNothing is signed until you approve.`,
    });
    await supabaseAdmin.from("token_launches").update({ approval_id: approval.id, updated_at: new Date().toISOString() }).eq("id", row.id);
    return { id: row.id, approvalExpiresAt: approval.expires_at };
  } catch (error) {
    await supabaseAdmin.from("token_launches").update({ status: "cancelled", error: (error instanceof Error ? error.message : String(error)).slice(0, 500), updated_at: new Date().toISOString() }).eq("id", row.id);
    throw error;
  }
}

/** Claim one fair attempt. A stale worker cannot reclaim or overwrite a newer claim. */
async function claimLaunch(id: string, userId?: string): Promise<Row | null> {
  const now = new Date();
  let read = supabaseAdmin.from("token_launches").select("*").eq("id", id).in("status", OPEN)
    .or(`claim_token.is.null,working_until.lt.${now.toISOString()}`);
  if (userId) read = read.eq("user_id", userId);
  else read = read.lte("next_attempt_at", now.toISOString());
  const { data: current, error: readError } = await read.maybeSingle();
  if (readError) throw new Error(clean(readError.message));
  if (!current) return null;
  const token = crypto.randomUUID();
  let write = supabaseAdmin.from("token_launches").update({
    claim_token: token, working_until: new Date(now.getTime() + 120_000).toISOString(),
    attempt_count: current.attempt_count + 1,
    next_attempt_at: new Date(now.getTime() + nextLaunchDelayMs(current.attempt_count)).toISOString(),
    error: null,
  }).eq("id", id).eq("attempt_count", current.attempt_count).in("status", OPEN).select("*");
  write = current.claim_token ? write.eq("claim_token", current.claim_token) : write.is("claim_token", null);
  const { data, error } = await write.maybeSingle();
  if (error) throw new Error(clean(error.message));
  return data;
}

/** Every status/evidence write requires the live claim and its expected stage. */
async function updateOwned(r: Row, patch: Database["public"]["Tables"]["token_launches"]["Update"], expectedStatus = r.status): Promise<Row> {
  const { data, error } = await supabaseAdmin.from("token_launches").update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", r.id).eq("claim_token", r.claim_token!).eq("status", expectedStatus)
    .gt("working_until", new Date().toISOString()).select("*");
  if (error || !data?.length) throw new Error("This launch's worker ownership ended before the update. No new transaction was broadcast.");
  return data[0]!;
}

async function assertUsedLaunchApproval(r: Row) {
  if (!r.approval_id) throw new Error("This token launch has no owner approval. Nothing was signed.");
  const { data } = await supabaseAdmin.from("send_approvals").select("id,status,user_id,link_id,ref_id,amount,from_address,to_address,meta").eq("id", r.approval_id).maybeSingle();
  if (!data || data.status !== "used" || data.user_id !== r.user_id || data.link_id !== r.link_id || data.ref_id !== r.id
    || Number(data.amount) !== TOKEN_LAUNCH_MAX_FEE || data.from_address !== r.issuer_address || data.to_address !== r.issuer_address
    || (data.meta as Record<string, unknown> | null)?.termsHash !== r.terms_hash) throw new Error("The owner approval does not match this token launch. Nothing was signed.");
}

/** True unless the node answers that it has never seen this transaction. A node that cannot answer keeps the launch open. */
async function rawTxKnownToNode(txid: string): Promise<boolean> {
  const { rpc } = await import("@/lib/rpc.server");
  try {
    await rpc("txc", "getrawtransaction", [txid, true]);
    return true;
  } catch (error) {
    return (error as { code?: number }).code !== -5;
  }
}

async function advanceClaimedLaunch(input: Row): Promise<void> {
  let r = input;
  if (r.status === "awaiting_approval") {
    const { latestApprovals, spendApproval, reservedApproval } = await import("@/lib/pocket-send/approvals.server");
    const approvals = await latestApprovals("token_launch", r.id);
    const approval = approvals[`omni:${r.kind}`];
    if (!approval || approval.status === "pending") return;
    if (["declined", "expired", "cancelled"].includes(approval.status)) {
      await updateOwned(r, { status: approval.status, error: `The owner ${approval.status} this token launch. Nothing was signed.` });
      return;
    }
    if (approval.status === "approved") await spendApproval({ purpose: "token_launch", id: approval.id, leg: `omni:${r.kind}`, userId: r.user_id, linkId: r.link_id, amount: TOKEN_LAUNCH_MAX_FEE, from: r.issuer_address, to: r.issuer_address, meta: { termsHash: r.terms_hash } });
    else {
      const used = await reservedApproval({ purpose: "token_launch", refId: r.id, leg: `omni:${r.kind}`, userId: r.user_id, linkId: r.link_id, amount: TOKEN_LAUNCH_MAX_FEE, from: r.issuer_address, to: r.issuer_address });
      if (!used || (used.meta as Record<string, unknown>).termsHash !== r.terms_hash) throw new Error("The owner approval is not available for this launch. Nothing was signed.");
    }
    r = await updateOwned(r, { status: "signing" }, "awaiting_approval");
  }

  if (r.status === "signing") {
    await assertUsedLaunchApproval(r);
    if (!r.creation_hex) {
      const terms: TokenTerms = {
        kind: r.kind as TokenTerms["kind"], name: r.name, category: r.category, subcategory: r.subcategory,
        url: r.url, data: r.data, divisible: r.divisible, initialSupply: r.initial_supply,
      };
      const unsigned = await buildUnsignedIssuance(terms, r.issuer_address);
      const feeTxc = unsigned.feeSats / 1e8;
      const { acquireAssetCapacity } = await import("@/lib/capacity.server");
      await acquireAssetCapacity(r.user_id, capacityFor(r.id), [{
        phase: "fee_creation", asset: "TXC", address: r.issuer_address, amount: feeTxc,
        readBalance: async () => {
          const { loadUtxosFor } = await import("@/lib/utxo/io.server");
          const coins = await loadUtxosFor("txc", r.issuer_address);
          return coins.reduce((sum, coin) => sum + coin.amount, 0);
        },
      }]);
      const { pocketSpendProblem } = await import("@/lib/set-asides.server");
      const spendProblem = await pocketSpendProblem(r.user_id, "txc", feeTxc, { address: r.issuer_address }, { exceptOwner: capacityFor(r.id) });
      if (spendProblem) throw new Error(spendProblem);
      const { withPocketKey, loadLink } = await import("@/lib/xchain/send.server");
      const activeLink = await loadLink(r.user_id);
      if (!activeLink || activeLink.id !== r.link_id || activeLink.addresses.TXC !== r.issuer_address || !activeLink.hasKey) throw new Error("Your trading pocket changed. This launch stopped before signing.");
      const signed = await signWithActiveClaim(r, unsigned, activeLink);
      // The update returns the persisted evidence, not the worker's local object.
      r = await updateOwned(r, {
        creation_txid: signed.txid, creation_hex: signed.hex, creation_fee_txc: feeTxc,
        payload_hex: unsigned.payload, status: "sent", sent_at: new Date().toISOString(),
      }, "signing");
    } else r = await updateOwned(r, { status: "sent" }, "signing");
  }

  if (r.status === "sent") {
    // Re-read the exact persisted bytes under the live claim immediately before broadcast.
    const { data: persisted, error: evidenceError } = await supabaseAdmin.from("token_launches").select("creation_txid,creation_hex,approval_id")
      .eq("id", r.id).eq("claim_token", r.claim_token!).eq("status", "sent").gt("working_until", new Date().toISOString()).maybeSingle();
    if (evidenceError || !persisted?.creation_hex || !persisted.creation_txid) throw new Error("Signed launch evidence is missing or no longer owned. Nothing new was broadcast.");
    if (persisted.approval_id) {
      const { recordApprovalTx } = await import("@/lib/pocket-send/approvals.server");
      await recordApprovalTx(persisted.approval_id, persisted.creation_txid);
    }
    const { rpc } = await import("@/lib/rpc.server");
    const { omniPath } = await import("@/lib/omni.server");
    let tx: { confirmations?: number; valid?: boolean; propertyid?: number };
    try {
      tx = await rpc("txc", "omni_gettransaction", [persisted.creation_txid], 12_000, await omniPath());
    } catch (error) {
      if ((error as { code?: number }).code === -5) {
        const decision = launchLostTxDecision({
          rawTxKnown: await rawTxKnownToNode(persisted.creation_txid),
          sentAt: r.sent_at,
          now: Date.now(),
        });
        if (decision === "wait") return;
        if (decision === "fail") {
          await updateOwned(r, {
            status: "failed",
            error: "The network no longer has this launch's transaction, so no token was created. You can start a new launch.",
          }, "sent");
          return;
        }
        await broadcastIssuance(persisted.creation_hex);
        return;
      }
      throw error;
    }
    if (tx.valid === false && (tx.confirmations ?? 0) >= 1) {
      await updateOwned(r, { status: "failed", error: "Omni rejected this launch in a confirmed block." }, "sent");
      return;
    }
    if (tx.valid === true && (tx.confirmations ?? 0) >= 1 && tx.propertyid) {
      await updateOwned(r, { status: "confirmed", property_id: tx.propertyid, confirmed_at: new Date().toISOString(), error: null }, "sent");
      const { notifyUser } = await import("@/lib/telegram.server");
      await notifyUser(r.user_id, "notify_settlement", `Your token ${r.name} is live on Omni Layer as property #${tx.propertyid}.`).catch(() => undefined);
    }
  }
}

async function signWithActiveClaim(r: Row, unsigned: import("./omni-issuance.server").UnsignedIssuance, link: import("@/lib/xchain/send.server").KeyedLink) {
  // updateOwned immediately after this returns fences an expired/replaced signer before broadcast.
  const { withPocketKey } = await import("@/lib/xchain/send.server");
  return withPocketKey(link, "TXC", r.issuer_address, async (priv) => signIssuance(unsigned, bytesToHex(priv)));
}

export async function advanceTokenLaunch(id: string, userId?: string) {
  const claimed = await claimLaunch(id, userId);
  if (!claimed) return;
  try {
    await advanceClaimedLaunch(claimed);
    await supabaseAdmin.from("token_launches").update({ working_until: null, claim_token: null, updated_at: new Date().toISOString() }).eq("id", id).eq("claim_token", claimed.claim_token!);
  } catch (error) {
    await supabaseAdmin.from("token_launches").update({ working_until: null, claim_token: null, error: (error instanceof Error ? error.message : String(error)).slice(0, 500), updated_at: new Date().toISOString() }).eq("id", id).eq("claim_token", claimed.claim_token!);
  }
}

export async function advanceOpenTokenLaunches() {
  const now = new Date().toISOString();
  const { data, error } = await supabaseAdmin.from("token_launches").select("id")
    .in("status", OPEN).lte("next_attempt_at", now).order("next_attempt_at", { ascending: true }).order("created_at", { ascending: true }).limit(25);
  if (error) throw new Error(clean(error.message));
  for (const row of data ?? []) await advanceTokenLaunch(row.id);
  return { checked: data?.length ?? 0 };
}

export async function cancelTokenLaunch(userId: string, id: string) {
  const { data, error } = await supabaseAdmin.from("token_launches").update({ status: "cancelled", error: "Cancelled by the owner before approval was spent.", updated_at: new Date().toISOString() })
    .eq("id", id).eq("user_id", userId).eq("status", "awaiting_approval")
    .is("claim_token", null).is("creation_hex", null).is("creation_txid", null).select("id,approval_id");
  if (error || !data?.length) throw new Error("Only a launch still waiting for approval, with no active worker, can be cancelled.");
  const approvalId = data[0]!.approval_id;
  if (approvalId) await supabaseAdmin.from("send_approvals").update({ status: "cancelled", decided_at: new Date().toISOString(), error: "Launch cancelled by owner" }).eq("id", approvalId).eq("status", "pending");
}
