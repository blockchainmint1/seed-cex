import { MAX_SEND_FEE } from "@/lib/utxo/fee-cap";
/**
 * Reading and sending from a member's HME trading pocket (instant-access link).
 *
 * Nothing here decides *whether* a send may happen — that's the approval
 * (approvals.server.ts). This file only knows where a member's coins are,
 * what they hold, and how to sign one transfer with the pocket key.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getChain, getLeg, isOmniLeg, retiredLegProblem, omniLegAsset, type ChainId, type LegId, type UtxoChainId } from "@/lib/chains";
import { feeReserveFor } from "@/lib/order-readiness";
import { pocketForLeg, pocketSendBlocker, type PocketId, type PocketSendUse } from "./rules";

export type PocketLink = {
  id: string;
  mode: string;
  account: number;
  hasKey: boolean;
  ciphertext: string | null;
  addresses: Partial<Record<string, string>>;
};

/** The member's one active HME link, with derived pocket addresses. Never returned to a browser. */
export async function activeLink(userId: string): Promise<PocketLink | null> {
  const { loadLink } = await import("@/lib/xchain/send.server");
  const l = await loadLink(userId);
  if (!l) return null;
  return { id: l.id, mode: l.mode, account: l.account, hasKey: l.hasKey, ciphertext: l.ciphertext, addresses: l.addresses };
}

/** Can this member send this leg from their pocket? Returns the link + address, or a plain reason.
 *  use "trade" = exchange order-book legs (Telegram tap only, no two-factor-before-link rule). */
export async function pocketSender(userId: string, leg: LegId, use: PocketSendUse = "send"): Promise<
  { ok: true; link: PocketLink; pocket: PocketId; address: string } | { ok: false; reason: string; link: PocketLink | null }
> {
  const retired = retiredLegProblem(leg);
  if (retired) return { ok: false, reason: retired, link: null };
  const pocket = pocketForLeg(leg);
  const link = await activeLink(userId);
  const address = link?.addresses[pocket] ?? null;
  let twoFactor: "ready" | "needs_2fa" | "needs_relink" | null = null;
  if (link && use !== "trade") {
    const { withdrawLinkStateFor } = await import("@/lib/two-factor.server");
    twoFactor = await withdrawLinkStateFor(userId, link.id).catch(() => null);
  }
  const { data: prof } = await supabaseAdmin
    .from("profiles")
    .select("telegram_verified, telegram_chat_id")
    .eq("id", userId)
    .maybeSingle();
  // A member who chose Seeds PIN approvals (testers) needs no Telegram for trades/swaps; withdrawals keep their own Telegram gate.
  const { approvalSetup } = await import("@/lib/approval-pin/method.server");
  const pinOnly = (await approvalSetup(userId).catch(() => null))?.method === "pin";
  const telegramVerified = pinOnly || (prof?.telegram_verified === true && Boolean(prof?.telegram_chat_id));
  const { chatTrusted } = await import("@/lib/step-up/step-up.server");
  const telegramConfirmed = pinOnly ? true : telegramVerified ? await chatTrusted(userId, prof?.telegram_chat_id) : true;
  const reason = pocketSendBlocker(
    {
      link: link ? { mode: link.mode, hasKey: link.hasKey, pocketAddress: address } : null,
      twoFactor,
      telegramVerified,
      telegramConfirmed,
    },
    pocket,
    use,
  );
  if (reason || !link || !address) return { ok: false, reason: reason ?? "No pocket address", link };
  return { ok: true, link, pocket, address };
}

const LEGACY_COLUMN: Record<PocketId, "txc_address" | "isk_address" | "ltc_address" | "evm_address" | null> = {
  TXC: "txc_address",
  ISK: "isk_address",
  LTC: "ltc_address",
  EVM: "evm_address",
  BTC: null, // Bitcoin pockets exist only on HME/coin/wallet links.
  XMR: null, // Monero exists only on HME/coin/wallet links, never the legacy wallet row.
};

/**
 * Where a member receives a leg: their HME pocket when linked (any mode — receiving
 * needs no key), otherwise the address saved on their old wallet record.
 */
export async function receiveAddress(userId: string, leg: LegId): Promise<string | null> {
  const pocket = pocketForLeg(leg);
  const link = await activeLink(userId).catch(() => null);
  const fromLink = link?.addresses[pocket];
  if (fromLink) return fromLink;
  const col = LEGACY_COLUMN[pocket];
  if (!col) return null;
  const { data } = await supabaseAdmin.from("wallets").select(col).eq("user_id", userId).maybeSingle();
  return ((data as Record<string, string | null> | null)?.[col] ?? null) || null;
}

/** Is `to` a well-formed address for this leg's network? */
export async function validDestination(leg: LegId, to: string): Promise<boolean> {
  const def = getLeg(leg);
  if (def.kind === "evm") {
    const { isValidEvmAddress } = await import("@/lib/evm/tx.server");
    return isValidEvmAddress(to);
  }
  if (def.kind === "xmr") {
    const { isMoneroAddress } = await import("@/lib/monero/rules");
    return isMoneroAddress(to);
  }
  if (def.kind === "btc") {
    const { isValidBtcAddress } = await import("@/lib/btc/tx.server");
    return isValidBtcAddress(to);
  }
  const { isValidUtxoAddress } = await import("@/lib/utxo/io.server");
  return isValidUtxoAddress((def.chain ?? "txc") as UtxoChainId, to);
}

function evmAssetFor(chainId: ChainId, leg: LegId) {
  const def = getLeg(leg);
  const chain = getChain(chainId);
  if (def.native) return chain.assets.find((a) => a.contract === null && a.symbol === def.symbol) ?? null;
  return chain.assets.find((a) => a.symbol === def.symbol && a.contract) ?? null;
}

export type PocketBalance = {
  /** Spendable amount of the leg's coin (largest single network for EVM coins). */
  balance: number | null;
  /** Coin that pays the network fee (TXC for TSD/wrapped, ETH/BNB/PLS for EVM tokens). */
  feeBalance: number | null;
  /** EVM only: the network the balance sits on. */
  chain: ChainId | null;
  reason: string | null;
};

/** TSD/wrapped coins need a little TXC on the same address for the Omni carrier fee. */
export const OMNI_CARRIER_FEE_TXC = 0.001;

/**
 * Live balance of one leg at a pocket address. `need` picks the EVM network that can cover it.
 * `balanceOnly` skips the TSD/wrapped-coin TXC fee read (feeBalance comes back null) for
 * callers that only show or reserve the coin itself; anything that sends must leave it off.
 * `display` reads TXC/ISK coins through loadDisplayUtxosFor (explorer index first) — for
 * balances shown on screen only, never for reserving, settling or sending.
 */
export async function pocketLegBalance(address: string, leg: LegId, need = 0, opts: { balanceOnly?: boolean; display?: boolean } = {}): Promise<PocketBalance> {
  const def = getLeg(leg);
  const retired = retiredLegProblem(leg);
  if (retired) return { balance: null, feeBalance: null, chain: null, reason: retired };
  try {
    if (isOmniLeg(leg)) {
      const { fetchOmniBalance } = await import("@/lib/omni.server");
      const { loadUtxosFor } = await import("@/lib/utxo/io.server");
      const { propertyId } = omniLegAsset(leg);
      const [omni, utxos] = await Promise.all([
        fetchOmniBalance(address, propertyId),
        opts.balanceOnly ? Promise.resolve(null) : loadUtxosFor("txc", address).catch(() => []),
      ]);
      if (!omni.online) return { balance: null, feeBalance: null, chain: null, reason: "The TEXITcoin node is not reachable" };
      return { balance: omni.balance, feeBalance: utxos ? Math.round(utxos.reduce((s, u) => s + u.amount, 0) * 1e8) / 1e8 : null, chain: null, reason: null };
    }
    if (def.kind === "xmr") {
      const { data } = await supabaseAdmin.from("monero_wallets").select("link_id, status").eq("address", address).limit(1).maybeSingle();
      if (data?.status !== "ready") return { balance: null, feeBalance: null, chain: null, reason: "Seeds hasn't finished reading your Monero pocket yet" };
      if (opts.display) {
        const { storedReading } = await import("@/lib/monero/wallet.server");
        const reading = await storedReading(data.link_id);
        return { balance: reading.balance, feeBalance: reading.balance, chain: null, reason: reading.balance === null ? "Couldn't read your Monero pocket" : null };
      }
      const { liveUnlocked } = await import("@/lib/monero/wallet.server");
      const { unitsToXmr } = await import("@/lib/monero/rules");
      const units = await liveUnlocked(data.link_id);
      const balance = units === null ? null : unitsToXmr(units);
      return { balance, feeBalance: balance, chain: null, reason: balance === null ? "Couldn't read your unlocked Monero balance" : null };
    }
    if (def.kind === "btc") {
      const { fetchBtcUtxos } = await import("@/lib/btc/io.server");
      const bal = Math.round((await fetchBtcUtxos(address)).reduce((s, u) => s + u.amount, 0) * 1e8) / 1e8;
      return { balance: bal, feeBalance: bal, chain: null, reason: null };
    }
    if (def.kind === "utxo") {
      const { loadUtxosFor, loadDisplayUtxosFor } = await import("@/lib/utxo/io.server");
      const utxos = opts.display ? await loadDisplayUtxosFor(def.chain as UtxoChainId, address) : await loadUtxosFor(def.chain as UtxoChainId, address, { atLeast: need });
      // Coin amounts are 8-decimal; summing floats leaves artifacts like 3.9994048999999996 (QA-0019).
      const bal = Math.round(utxos.reduce((s, u) => s + u.amount, 0) * 1e8) / 1e8;
      return { balance: bal, feeBalance: bal, chain: null, reason: null };
    }
    const { fetchTokenBalance } = await import("@/lib/evm.server");
    let best: PocketBalance = { balance: null, feeBalance: null, chain: null, reason: `Couldn't read ${def.symbol}` };
    for (const c of (def.evmChains ?? []) as ChainId[]) {
      const asset = evmAssetFor(c, leg);
      if (!asset) continue;
      const [bal, gas] = await Promise.all([
        fetchTokenBalance(c, asset.contract, address, asset.decimals),
        asset.contract ? fetchTokenBalance(c, null, address, 18) : Promise.resolve(null),
      ]);
      if (bal == null) continue;
      const cur: PocketBalance = { balance: bal, feeBalance: asset.contract ? gas : bal, chain: c, reason: null };
      if (best.balance == null || bal > best.balance) best = cur;
      if (need > 0 && bal >= need) return cur;
    }
    return best;
  } catch (e) {
    return { balance: null, feeBalance: null, chain: null, reason: e instanceof Error ? e.message : "Couldn't read the pocket" };
  }
}

/**
 * The leg's balance on every network it can sit on (one row for TXC/ISK/LTC/Omni coins;
 * one per network for EVM coins like USDC). Live reads, for set-aside checks
 * (set-asides.server.ts). null = nothing could be read.
 */
export async function pocketLegBalancesByNetwork(address: string, leg: LegId): Promise<Array<{ network: string | null; balance: number }> | null> {
  const def = getLeg(leg);
  if (def.kind !== "evm") {
    const b = await pocketLegBalance(address, leg, 0, { balanceOnly: true });
    return b.balance == null ? null : [{ network: null, balance: b.balance }];
  }
  const { fetchTokenBalance } = await import("@/lib/evm.server");
  const rows = await Promise.all(
    ((def.evmChains ?? []) as ChainId[]).map(async (c) => {
      const asset = evmAssetFor(c, leg);
      if (!asset) return null;
      const bal = await fetchTokenBalance(c, asset.contract, address, asset.decimals).catch(() => null);
      return bal == null ? null : { network: c as string, balance: bal };
    }),
  );
  const ok = rows.filter((r): r is { network: string; balance: number } => r != null);
  return ok.length ? ok : null;
}

/** Can the pocket cover `amount` plus its network fee? Plain reason, or null. */
/** keepFee: preflight checks (order, fill, P2P open) keep room for a coin that pays its own fee; the send itself does not. */
export function coverProblem(leg: LegId, b: PocketBalance, amount: number, keepFee = false): string | null {
  const sym = getLeg(leg).symbol;
  if (b.balance == null) return b.reason ?? `Couldn't read your ${sym} balance`;
  if (b.balance + 1e-8 < amount) return `Your trading pocket holds ${b.balance} ${sym}, needs ${amount}`;
  // Coins that pay their own fee must keep room for it (trade cd56394b: sold 1000 of 1000 ISK, fee couldn't be paid).
  const reserve = keepFee ? feeReserveFor(leg) : 0;
  if (reserve > 0 && b.balance + 1e-8 < amount + reserve) return `Your trading pocket holds ${b.balance} ${sym}; sending ${amount} also needs about ${reserve} ${sym} for the network fee`;
  if (isOmniLeg(leg) && (b.feeBalance ?? 0) < OMNI_CARRIER_FEE_TXC) {
    return `Sending ${sym} costs a small TXC network fee, and your Seeds trading pocket has ${Number((b.feeBalance ?? 0).toFixed(8))} TXC. TXC elsewhere in your HME Wallet doesn't count: send about 0.01 TXC to your pocket's TXC address (Account → Deposit → TXC), then try again`;
  }
  if (getLeg(leg).kind === "evm" && b.feeBalance != null && b.feeBalance <= 0) {
    return `Your trading pocket has no ${b.chain ? getChain(b.chain).nativeSymbol : "gas"} for the network fee`;
  }
  return null;
}

/** Live EVM fee preflight used before a match pays either side. */
export async function pocketFeeProblem(leg: LegId, from: string, to: string, amount: number, bal: PocketBalance): Promise<string | null> {
  if (leg === "btc") {
    try {
      const { fetchBtcUtxos, fetchBtcFeeRate } = await import("@/lib/btc/io.server");
      const { estimateBtcTransferFeeSats } = await import("@/lib/btc/tx.server");
      const { btcFeeProblem } = await import("@/lib/btc/p2p-btc");
      const [utxos, rate] = await Promise.all([fetchBtcUtxos(from), fetchBtcFeeRate()]);
      return btcFeeProblem(estimateBtcTransferFeeSats(amount, utxos, rate));
    } catch { return "Couldn't check the Bitcoin network fee or earlier payments. Nothing was sent."; }
  }
  if (getLeg(leg).kind !== "evm") return null;
  if (!bal.chain) return "Couldn't check the network fee. Nothing was sent.";
  const asset = evmAssetFor(bal.chain, leg);
  if (!asset) return "Couldn't check the network fee. Nothing was sent.";
  const { estimateGas, suggestFees } = await import("@/lib/evm.server");
  const { toBaseUnits, erc20TransferData } = await import("@/lib/evm/tx.server");
  const { evmFeeRoomProblem } = await import("@/lib/settle/fee-room");
  try {
    const native = asset.contract === null;
    const units = toBaseUnits(amount, asset.decimals);
    const [gas, fees] = await Promise.all([
      estimateGas(bal.chain, { from, to: asset.contract ?? to, data: native ? "0x" : erc20TransferData(to, units), value: native ? `0x${units.toString(16)}` : "0x0" }),
      suggestFees(bal.chain),
    ]);
    const fee = fees ? Number(((gas ?? (native ? 21_000n : 90_000n)) * 12n / 10n) * fees.maxFeePerGas) / 1e18 : null;
    return evmFeeRoomProblem(native ? bal.balance : bal.feeBalance, amount, native, fee, getChain(bal.chain).nativeSymbol);
  } catch { return "Couldn't check the network fee. Nothing was sent."; }
}

/** raw = the signed transaction (rebroadcast if the network drops it); nonce = EVM only. */
export type PocketSendResult = { txid: string; chain: string; from: string; raw?: string; nonce?: number };

/**
 * Sign and broadcast ONE transfer from the pocket. Callers must already have spent a
 * matching approval (approvals.server.ts → spendApproval). The key is opened last and wiped.
 */
export async function sendFromPocket(p: {
  link: PocketLink;
  leg: LegId;
  from: string;
  to: string;
  amount: number;
  /** Called with the txid before broadcast where the network allows it. */
  record?: (txid: string) => Promise<void>;
  /** Full signed evidence must be durable before an exchange leg is broadcast. */
  beforeBroadcast?: (sent: PocketSendResult) => Promise<void>;
  capacity?: { kind: string; id: string };
  /** Exchange legs must prove the same fenced claim for every capacity acquisition. */
  escrowClaim?: string;
}): Promise<PocketSendResult> {
  const retired = retiredLegProblem(p.leg);
  if (retired) throw new Error(retired);
  if (!p.capacity) throw new Error("Every pocket payment needs its own capacity reservation. Nothing was sent.");
  if (p.capacity.kind === "escrow" && !p.escrowClaim) throw new Error("Exchange capacity needs its fenced worker claim. Nothing was sent.");
  const { data: owner, error: ownerError } = await supabaseAdmin.from("hme_links").select("user_id").eq("id",p.link.id).single();
  if (ownerError || !owner) throw new Error("Could not verify the pocket owner. Nothing was sent.");
  const capacity = p.capacity;
  const acquire = async (items: Array<{ phase: string; asset: string; address: string; amount: number; readBalance: () => Promise<number | null> }>) => {
    const { acquireAssetCapacity, acquireEscrowAssetCapacity } = await import("@/lib/capacity.server");
    if (capacity.kind === "escrow") await acquireEscrowAssetCapacity(owner.user_id,capacity.id,p.escrowClaim!,items);
    else await acquireAssetCapacity(owner.user_id,capacity,items);
  };
  const reserve = async (phase: string, asset: string, amount: number, readBalance: () => Promise<number | null>) => {
    await acquire([{phase,asset,address:p.from,amount,readBalance}]);
  };
  const def = getLeg(p.leg);
  const pocket = pocketForLeg(p.leg);
  if (!(await validDestination(p.leg, p.to))) throw new Error(`Not a valid ${def.symbol} address: ${p.to}`);
  const { withPocketKey } = await import("@/lib/xchain/send.server");
  const { bytesToHex } = await import("@noble/hashes/utils.js");
  const { assertTsdLinkSpend } = await import("@/lib/xchain/tsd-holds.server");

  if (isOmniLeg(p.leg)) {
    const b = await pocketLegBalance(p.from,p.leg,p.amount);
    await acquire([
      {phase:"input",asset:def.symbol,address:p.from,amount:p.amount,readBalance:async()=>(await pocketLegBalance(p.from,p.leg,p.amount)).balance},
      {phase:"fee_txc",asset:"TXC",address:p.from,amount:MAX_SEND_FEE.txc,readBalance:async()=>(await pocketLegBalance(p.from,p.leg,p.amount)).feeBalance},
    ]);
    await assertTsdLinkSpend(p.link.id,def.symbol,b.balance,p.amount,undefined,capacity);
    await assertTsdLinkSpend(p.link.id,"TXC",b.feeBalance,MAX_SEND_FEE.txc,undefined,capacity);
    const { omniSimpleSend } = await import("@/lib/omni.server");
    const { propertyId } = omniLegAsset(p.leg);
    const sent = await withPocketKey(p.link, pocket, p.from, (priv) =>
      omniSimpleSend({ privateKeyHex: bytesToHex(priv), fromAddress: p.from, toAddress: p.to, amount: p.amount, propertyId,
        beforeSignedBroadcast: async (txid, raw) => {
          await p.beforeBroadcast?.({ txid, raw, chain: "txc", from: p.from });
          await p.record?.(txid);
        } }),
    );
    return { txid: sent.txid, chain: "txc", from: p.from, raw: sent.hex };
  }

  if (def.kind === "utxo") {
    const chain = def.chain as UtxoChainId;
    const { loadUtxosFor, feeRateFor, broadcastFor, p2pkhVersionOf, assertNodeAccepts } = await import("@/lib/utxo/io.server");
    const { buildAndSignTransfer } = await import("@/lib/txc/tx.server");
    const [utxos, feeRate] = await Promise.all([loadUtxosFor(chain, p.from, { atLeast: p.amount }), feeRateFor(chain)]);
    const sourceAsset = p.leg === "txc" ? "TXC" : p.leg === "ltc" ? "LTC.LTC" : "ISK";
    await reserve("input",sourceAsset,p.amount,async()=>{
      const current=await loadUtxosFor(chain,p.from,{atLeast:p.amount});
      return current.reduce((s,u)=>s+u.amount,0);
    });
    await assertTsdLinkSpend(p.link.id,sourceAsset,utxos.reduce((s,u)=>s+u.amount,0),p.amount,undefined,capacity);
    const built = await withPocketKey(p.link, pocket, p.from, async (priv) =>
      buildAndSignTransfer({
        privateKeyHex: bytesToHex(priv), fromAddress: p.from, toAddress: p.to, amount: p.amount,
        utxos, feeRate, p2pkhVersion: p2pkhVersionOf(chain), symbol: def.symbol,
      }),
    );
    await assertNodeAccepts(chain, built.hex); // audit DN2: before anything is recorded
    await reserve("fee_utxo",sourceAsset,built.feeSats/1e8,async()=>{
      const current=await loadUtxosFor(chain,p.from,{atLeast:p.amount});
      return current.reduce((s,u)=>s+u.amount,0);
    });
    await assertTsdLinkSpend(p.link.id,sourceAsset,utxos.reduce((s,u)=>s+u.amount,0),p.amount+built.feeSats/1e8,undefined,capacity);
    // Audit SI1: claim the coins before the payment is recorded, not only when it is sent.
    const { reserveSignedInputs } = await import("@/lib/utxo/signed-inputs.server");
    await reserveSignedInputs(chain, built.hex);
    await p.beforeBroadcast?.({ txid: built.txid, raw: built.hex, chain, from: p.from });
    if (p.record) await p.record(built.txid);
    const txid = await broadcastFor(chain, built.hex);
    return { txid: txid || built.txid, chain, from: p.from, raw: built.hex };
  }

  if (def.kind === "btc") {
    // Real Bitcoin. Shared spend lock plus pending-network checks prevent reusing uncertain payment inputs.
    const { withPocketSpendLock } = await import("@/lib/set-asides.server");
    return withPocketSpendLock(owner.user_id, async () => {
      const { fetchBtcFeeRate, fetchBtcUtxos, broadcastBtcTx } = await import("@/lib/btc/io.server");
      const { buildAndSignBtcTransfer, feeCheckedBtcTransfer } = await import("@/lib/btc/tx.server");
      const readTotal = async () => Math.round((await fetchBtcUtxos(p.from)).reduce((s, u) => s + u.amount, 0) * 1e8) / 1e8;
      const [utxos, feeRate] = await Promise.all([fetchBtcUtxos(p.from), fetchBtcFeeRate()]);
      const have = Math.round(utxos.reduce((s, u) => s + u.amount, 0) * 1e8) / 1e8;
      await reserve("input", "BTC.BTC", p.amount, readTotal);
      const built = await feeCheckedBtcTransfer({ amount: p.amount, utxos, feeRate }, () =>
        withPocketKey(p.link, pocket, p.from, async (priv) =>
          buildAndSignBtcTransfer({ privateKeyHex: bytesToHex(priv), fromAddress: p.from, toAddress: p.to, amount: p.amount, utxos, feeRate })));
      await reserve("fee_btc", "BTC.BTC", built.feeSats / 1e8, readTotal);
      await assertTsdLinkSpend(p.link.id, "BTC.BTC", have, p.amount + built.feeSats / 1e8, undefined, capacity);
      await p.beforeBroadcast?.({ txid: built.txid, raw: built.hex, chain: "btc", from: p.from });
      if (p.record) await p.record(built.txid);
      const txid = await broadcastBtcTx(built.hex);
      return { txid: txid || built.txid, chain: "btc", from: p.from, raw: built.hex };
    });
  }

  if (def.kind === "xmr") {
    if (!p.record) throw new Error("A Monero transaction id must be recorded before broadcast. Nothing was sent.");
    const { xmrToUnits, XMR_MAX_FEE } = await import("@/lib/monero/rules");
    const { sendMonero } = await import("@/lib/monero/wallet.server");
    await acquire([
      {phase:"input",asset:"XMR.XMR",address:p.from,amount:p.amount,readBalance:async()=>(await pocketLegBalance(p.from,p.leg,p.amount)).balance},
      {phase:"fee_xmr",asset:"XMR.XMR",address:p.from,amount:XMR_MAX_FEE,readBalance:async()=>(await pocketLegBalance(p.from,p.leg,p.amount)).balance},
    ]);
    const txid = await sendMonero(p.link, p.from, p.to, xmrToUnits(p.amount), p.record);
    return { txid, chain: "xmr", from: p.from };
  }

  // EVM: pick the network that holds enough, then sign an EIP-1559 transfer.
  const bal = await pocketLegBalance(p.from, p.leg, p.amount);
  const problem = coverProblem(p.leg, bal, p.amount);
  if (problem || !bal.chain) throw new Error(problem ?? `No network holds enough ${def.symbol}`);
  const chainId = bal.chain;
  const chain = getChain(chainId);
  const asset = evmAssetFor(chainId, p.leg);
  if (!asset) throw new Error(`${def.symbol} is not listed on ${chain.name}`);
  const { estimateGas, sendRawTransaction, suggestFees, evmRpc } = await import("@/lib/evm.server");
  const { erc20TransferData, signEip1559, toBaseUnits } = await import("@/lib/evm/tx.server");
  const isNative = asset.contract === null;
  const units = toBaseUnits(p.amount, asset.decimals);
  const value = isNative ? units : 0n;
  const data = isNative ? "0x" : erc20TransferData(p.to, units);
  const target = isNative ? p.to : (asset.contract as string);
  // Audit LN2b: one EVM send at a time per pocket, shared with the swap engines.
  const { withEvmSignLock } = await import("@/lib/evm/sign-lock.server");
  return withEvmSignLock(chainId, p.from, async ({ nextNonce }) => {
    const [nonce, fees, gas] = await Promise.all([
      nextNonce(),
      suggestFees(chainId),
      estimateGas(chainId, { from: p.from, to: target, data, value: `0x${value.toString(16)}` }),
    ]);
    if (!fees) throw new Error(`${chain.name} didn't return fee data. Nothing was sent.`);
    const gasLimit = ((gas ?? (isNative ? 21_000n : 90_000n)) * 12n) / 10n;
    // Worst-case network fee, in the chain's own coin. Refuse before signing if the pocket can't pay it.
    const maxFee = Number(gasLimit * fees.maxFeePerGas) / 1e18;
    const feeHave = isNative ? (bal.balance ?? 0) - p.amount : (bal.feeBalance ?? 0);
    if (feeHave + 1e-12 < maxFee) {
      throw new Error(`Your trading pocket needs about ${maxFee.toPrecision(3)} ${chain.nativeSymbol} on ${chain.name} for the network fee. Nothing was sent.`);
    }
    const { tsdEvmAsset } = await import("@/lib/xchain/tsd-holds");
    const sourceAsset = tsdEvmAsset(chainId,def.symbol,asset.contract);
    const feeAsset = tsdEvmAsset(chainId,chain.nativeSymbol,null);
    if (sourceAsset) {
      await reserve("input",sourceAsset,p.amount,async()=>(await pocketLegBalance(p.from,p.leg,p.amount)).balance);
      await assertTsdLinkSpend(p.link.id,sourceAsset,bal.balance,p.amount,undefined,capacity);
    }
    if (feeAsset) {
      await reserve("fee_evm",feeAsset,maxFee,async()=>{
        const current=await evmRpc<string>(chainId,"eth_getBalance",[p.from,"latest"]);
        return current?Number(BigInt(current))/1e18:null;
      });
      await assertTsdLinkSpend(p.link.id,feeAsset,feeHave,maxFee,undefined,capacity);
    }
    const signed = await withPocketKey(p.link, "EVM", p.from, async (priv) =>
      signEip1559({
        privateKeyHex: bytesToHex(priv), chainId: chain.evmChainId as number, nonce,
        maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
        gasLimit, to: target, value, data,
      }),
    );
    if (signed.from.toLowerCase() !== p.from.toLowerCase()) throw new Error("The stored key doesn't match your pocket address. Nothing was sent.");
    await p.beforeBroadcast?.({ txid: signed.hash, raw: signed.raw, chain: chainId, from: p.from, nonce });
    if (p.record) await p.record(signed.hash);
    await sendRawTransaction(chainId, signed.raw);
    return { txid: signed.hash, chain: chainId, from: p.from, raw: signed.raw, nonce };
  });
}
