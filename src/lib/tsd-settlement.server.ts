/**
 * Real TSD settlement on the TEXITcoin Omni Layer.
 *
 * TSD (Texas Stable Dollar) is Omni property #39. It rides on ordinary TEXITcoin
 * addresses, so the *same* authorized trading branch that delivers TXC also
 * delivers TSD — with its own cap, stored as a separate `asset = 'TSD'`
 * authorization row.
 *
 * The path mirrors the TXC and USDC legs: authorization → cap/expiry gate →
 * decrypt branch key → node builds the Omni carrier tx → sign locally →
 * broadcast → watch confirmations. Every gate lives in `loadTsdDelegation`.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { assertDeliverer, claimLeg, spendWithin } from "./settle-guard.server";
import { omniLegAsset, type OmniLegId } from "@/lib/chains";
import { decryptDelegatedKey } from "./delegation.server";
import { fetchOmniBalance, fetchOmniTx, omniSimpleSend } from "./omni.server";
import { rpcConfigured } from "./rpc.server";
import { isValidTxcAddress } from "./txc/tx.server";
import { loadUtxos, refreshTradeStatus } from "./settlement.server";
import { delivererOf, legAmount, legRole, receiverOf as receiverFor, type TradeShape } from "./leg-roles";

const CONFIRMATIONS_REQUIRED = 2;
/** Whole TXC the branch needs on hand to pay the Omni carrier's miner fee. */
const CARRIER_FEE_TXC = 0.001;

type TradeParties = TradeShape;

/** Whoever delivers this Omni leg of the pair. */
function senderOf(t: TradeParties, leg: OmniLegId): string {
  return delivererOf(t, legRole(t.pair, leg)) as string;
}

function receiverOf(t: TradeParties, leg: OmniLegId): string {
  return receiverFor(t, legRole(t.pair, leg)) as string;
}

async function loadTrade(userId: string, tradeId: string): Promise<TradeParties> {
  const { data, error } = await supabaseAdmin
    .from("trades")
    .select("id, status, side, amount, price, pair, maker_id, taker_id")
    .eq("id", tradeId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Trade not found");
  const t = data as unknown as TradeParties;
  if (t.maker_id !== userId && t.taker_id !== userId) {
    throw new Error("Forbidden: you are not a party to this trade");
  }
  return t;
}

type TsdDelegation = {
  address: string;
  maxAmount: number;
  expiresAt: string;
  ciphertext: string;
};

/** The sender's live authorization for this asset. Expired rows die first. */
async function loadTsdDelegation(userId: string, assetSymbol: string): Promise<TsdDelegation | null> {
  await supabaseAdmin.rpc("purge_expired_delegations");
  const { data, error } = await supabaseAdmin
    .from("wallet_delegations")
    .select("trading_address, max_amount, expires_at, key_ciphertext")
    .eq("user_id", userId)
    .eq("chain", "txc")
    .eq("asset", assetSymbol)
    .is("revoked_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    address: data.trading_address,
    maxAmount: Number(data.max_amount),
    expiresAt: data.expires_at,
    ciphertext: data.key_ciphertext,
  };
}

function tsdAmountOf(t: TradeParties, leg: OmniLegId, expected?: number | null): number {
  return legAmount(t, legRole(t.pair, leg), expected);
}

/* --------------------------------- preview -------------------------------- */

export type TsdPreview = {
  ready: boolean;
  reason: string | null;
  fromAddress: string | null;
  toAddress: string | null;
  balance: number | null;
  /** TXC on the branch, needed for the Omni carrier's miner fee. */
  feeBalance: number | null;
  amount: number;
  propertyId: number;
  nodeOnline: boolean;
  /** "pocket" = paid from the member's HME pocket after a Telegram approval. */
  source?: "pocket" | "legacy";
  fault?: import("@/lib/order-readiness").PreflightFault;
  approval?: string | null;
};

export async function previewTsdSettlement(
  userId: string,
  tradeId: string,
  leg: OmniLegId = "tsd",
): Promise<TsdPreview> {
  const { symbol, propertyId } = omniLegAsset(leg);
  const t = await loadTrade(userId, tradeId);
  const sender = senderOf(t, leg);
  const receiver = receiverOf(t, leg);

  const { data: escrowLeg } = await supabaseAdmin
    .from("escrows")
    .select("expected_amount")
    .eq("trade_id", t.id)
    .eq("leg", leg)
    .maybeSingle();

  const amount = tsdAmountOf(t, leg, escrowLeg?.expected_amount);
  const base: TsdPreview = {
    ready: false,
    reason: null,
    fromAddress: null,
    toAddress: null,
    balance: null,
    feeBalance: null,
    amount,
    propertyId,
    nodeOnline: rpcConfigured("txc"),
  };

  if (!base.nodeOnline) return { ...base, reason: "The TEXITcoin node is not reachable" };

  const [del, { data: wallet }] = await Promise.all([
    loadTsdDelegation(sender, symbol),
    supabaseAdmin.from("wallets").select("txc_address").eq("user_id", receiver ?? "").maybeSingle(),
  ]);

  const toAddress = wallet?.txc_address ?? null;
  if (!del) {
    // No old-style authorization: the leg is paid from the member's HME pocket.
    const { previewPocketLeg } = await import("./pocket-send/trade.server");
    const p = await previewPocketLeg(userId, tradeId, leg);
    return { ...base, ready: p.ready, reason: p.reason, fromAddress: p.fromAddress, toAddress: p.toAddress,
      balance: p.balance, feeBalance: p.feeBalance, source: "pocket", approval: p.approval, fault: p.fault };
  }

  const ctx = { ...base, fromAddress: del.address, toAddress };
  if (new Date(del.expiresAt).getTime() <= Date.now()) {
    return { ...ctx, reason: `The ${symbol} authorization has expired` };
  }
  if (amount > del.maxAmount + 1e-8) {
    return { ...ctx, reason: `Trade size exceeds the authorized cap of ${del.maxAmount} ${symbol}` };
  }
  if (!toAddress || !isValidTxcAddress(toAddress)) {
    return { ...ctx, reason: "The seller has no valid TEXITcoin receiving address" };
  }

  const [omni, utxos] = await Promise.all([
    fetchOmniBalance(del.address, propertyId),
    loadUtxos(del.address).catch(() => []),
  ]);
  const feeBalance = utxos.reduce((sum, u) => sum + u.amount, 0);

  if (omni.balance < amount) {
    return {
      ...ctx,
      balance: omni.balance,
      feeBalance,
      reason: `The authorized branch holds ${omni.balance.toFixed(8)} ${symbol}, needs ${amount.toFixed(8)}`,
    };
  }
  if (feeBalance < CARRIER_FEE_TXC) {
    return {
      ...ctx,
      balance: omni.balance,
      feeBalance,
      reason: `The branch needs about ${CARRIER_FEE_TXC} TXC to pay the Omni carrier fee`,
    };
  }

  return { ...ctx, ready: true, balance: omni.balance, feeBalance };
}

/* -------------------------------- settlement ------------------------------ */

export type TsdSettleResult = { txid: string; amount: number; to: string; propertyId: number };

export async function settleTsdLeg(
  userId: string,
  tradeId: string,
  leg: OmniLegId = "tsd",
): Promise<TsdSettleResult> {
  const { symbol, propertyId } = omniLegAsset(leg);
  const t = await loadTrade(userId, tradeId);
  if (t.status === "settled") throw new Error("This trade is already settled");
  if (t.status === "disputed") throw new Error("This trade is in dispute");
  if (t.status === "arbitrated") throw new Error("This trade was closed by the Seeds team");

  const sender = senderOf(t, leg);
  const receiver = receiverOf(t, leg);
  if (!sender || !receiver) throw new Error("This trade has no counterparty yet");
  assertDeliverer(userId, sender, symbol);

  const { data: escrowLeg } = await supabaseAdmin
    .from("escrows")
    .select("id, status, release_txid, expected_amount")
    .eq("trade_id", t.id)
    .eq("leg", leg)
    .maybeSingle();
  if (!escrowLeg) throw new Error(`${symbol} escrow leg not found`);
  if (escrowLeg.release_txid && !escrowLeg.release_txid.startsWith("sim-")) {
    throw new Error(`The ${symbol} leg has already been broadcast`);
  }

  const del = await loadTsdDelegation(sender, symbol);
  if (!del) {
    const { settlePocketLeg } = await import("./pocket-send/trade.server");
    const r = await settlePocketLeg(userId, tradeId, leg);
    return { txid: r.txid, amount: r.amount, to: r.to, propertyId };
  }
  if (new Date(del.expiresAt).getTime() <= Date.now()) {
    throw new Error(`The ${symbol} authorization has expired`);
  }

  const amount = tsdAmountOf(t, leg, escrowLeg.expected_amount);
  if (amount > del.maxAmount + 1e-8) {
    throw new Error(`Trade size ${amount} ${symbol} exceeds the authorized cap of ${del.maxAmount}`);
  }

  const { data: wallet } = await supabaseAdmin
    .from("wallets")
    .select("txc_address")
    .eq("user_id", receiver)
    .maybeSingle();
  const to = wallet?.txc_address;
  if (!to || !isValidTxcAddress(to)) {
    throw new Error("The seller has no valid TEXITcoin receiving address");
  }

  const omni = await fetchOmniBalance(del.address, propertyId);
  if (!omni.online) throw new Error("The TEXITcoin node is not reachable");
  if (omni.balance < amount) {
    throw new Error(
      `The authorized branch holds ${omni.balance.toFixed(8)} ${symbol}, needs ${amount.toFixed(8)}`,
    );
  }

  const { loadUtxosFor } = await import("@/lib/utxo/io.server");
  const { MAX_SEND_FEE } = await import("@/lib/utxo/fee-cap");
  const unclaim = await claimLeg(escrowLeg.id);
  let evidenceSaved = false;
  let sent: Awaited<ReturnType<typeof omniSimpleSend>>;
  try {
    const { acquireEscrowAssetCapacity } = await import("@/lib/capacity.server");
    await acquireEscrowAssetCapacity(sender,escrowLeg.id,unclaim.claimedAt,[
      {phase:"input",asset:symbol,address:del.address,amount,readBalance:async()=>{const b=await fetchOmniBalance(del.address,propertyId);return b.online?b.balance:null;}},
      {phase:"fee_txc",asset:"TXC",address:del.address,amount:MAX_SEND_FEE.txc,readBalance:async()=>{const u=await loadUtxosFor("txc",del.address);return u.reduce((s,x)=>s+x.amount,0);}},
    ]);
    sent = await spendWithin(sender, "txc", symbol, amount, async () =>
      // Decrypt last: everything above can fail without touching key material.
      omniSimpleSend({
        privateKeyHex: await decryptDelegatedKey(del.ciphertext, "delegation:legacy"),
        fromAddress: del.address,
        toAddress: to,
        amount,
        propertyId,
        beforeSignedBroadcast: async (txid, raw) => {
          const { saveSignedEscrow } = await import("./settle/send-evidence.server");
          await saveSignedEscrow(escrowLeg.id, unclaim.claimedAt, { txid, raw, chain: "txc", from: del.address });
          evidenceSaved = true;
        },
      }),
      () => evidenceSaved,
    );
  } catch (e) {
    if (evidenceSaved) throw new Error("This leg is already being sent; its saved payment is waiting for the network check.");
    await unclaim();
    throw e;
  }

  await supabaseAdmin
    .from("escrows")
    .update({ status: "released", release_txid: sent.txid, funded_amount: amount, confirmations: 0 })
    .eq("id", escrowLeg.id);

  await supabaseAdmin.from("trade_events").insert({
    trade_id: t.id,
    actor_id: userId,
    event: `${leg}_broadcast`,
    detail: {
      txid: sent.txid,
      amount,
      to,
      from: del.address,
      property_id: propertyId,
      simulated: false,
    },
  });

  await refreshTradeStatus(t.id);

  return { txid: sent.txid, amount, to, propertyId };
}

/* ------------------------------- confirmations ---------------------------- */

export type TsdWatchResult = {
  tradeId: string;
  txid: string | null;
  confirmations: number | null;
  valid: boolean | null;
  invalidReason: string | null;
};

export async function watchTsdLeg(
  userId: string,
  tradeId: string,
  leg: OmniLegId = "tsd",
): Promise<TsdWatchResult> {
  const t = await loadTrade(userId, tradeId);

  const { data: escrowLeg } = await supabaseAdmin
    .from("escrows")
    .select("id, release_txid, confirmations")
    .eq("trade_id", t.id)
    .eq("leg", leg)
    .maybeSingle();
  if (!escrowLeg) throw new Error(`${leg.toUpperCase()} escrow leg not found`);

  const txid = escrowLeg.release_txid;
  if (!txid || txid.startsWith("sim-")) {
    return { tradeId, txid: null, confirmations: null, valid: null, invalidReason: null };
  }

  const status = await fetchOmniTx(txid);
  if (status.confirmations !== null) {
    await supabaseAdmin
      .from("escrows")
      .update({ confirmations: status.confirmations })
      .eq("id", escrowLeg.id);
    if (status.confirmations >= CONFIRMATIONS_REQUIRED) await refreshTradeStatus(t.id);
  }

  return {
    tradeId,
    txid,
    confirmations: status.confirmations,
    valid: status.valid,
    invalidReason: status.invalidReason,
  };
}
