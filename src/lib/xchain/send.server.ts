/**
 * Send a THORChain or Maya swap from a member's instant-access HME trading pocket.
 *
 * Order matters, and every step fails closed:
 *  1. Re-quote on the server (never trust the browser's quote) and require every
 *     pre-send check: memo pays exactly the destination/coin, price limit,
 *     vault (and EVM router) confirmed by 2 independent servers, fresh quote.
 *  2. The fresh quote may be at most 1% worse than the one the member confirmed.
 *  3. reserve_swap_send (database): one send per pocket at a time, per-swap and
 *     daily dollar caps — before any key is decrypted.
 *  4. Decrypt the pocket key, check it controls the funding address, build and
 *     sign locally, store the txid, then broadcast. The key is wiped after.
 */
import { maybeBroadcast } from "@/lib/broadcast-rules";
import { requireEthereumMinimum } from "@/lib/swap/minimum";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { edAddress } from "@/lib/pockets/ed25519-chains";
import { moneroAddressFromSeedKey } from "@/lib/pockets/monero";
import { bytesToHex } from "@noble/hashes/utils.js";
import { bech32, hex } from "@scure/base";
import { cardanoBaseAddress, xprvToXpub } from "@/lib/pockets/cardano";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { decryptDelegatedKey } from "@/lib/delegation.server";
import { linkRef } from "@/lib/pocket-key-format";
import type { PocketCoin } from "@/lib/pockets/coins";
import { pocketReceiveAddress, receivePrivateKey } from "@/lib/pockets/derive";
import { addressFor, solAddress } from "@/lib/pockets/encode";
import { PROTOCOL_LABEL, swapCoin, type Protocol, type SwapCoin } from "./assets";
import { destinationValid, toBaseUnits } from "./safety";
import { allowanceData, approveData, DECIMALS_CALL, depositWithExpiryData, NATIVE_ASSET, roundTo1e8Units, tokenContract, toTokenUnits } from "./evm-router";
import { isOwnPocketDestination, outsideSwapProblem, MIN_SEND_QUOTE_SECONDS, requoteOk, SEND_PROTOCOL, SEND_PROTOCOLS, sendBlocker, sendSource, swapEvmNetwork, swapLimitsFor, swapProgress, thorTxId, type SendKind, type ThorTxStatus } from "./send-rules";
import type { SendPlan } from "./router.server";
import { USDT_TRON_ASSET, tronUsdtBlocker } from "@/lib/pockets/tron-usdt";
import { signWithCurrentSigner } from "./signer-refresh";

export type SwapLink = { id: string; mode: string; account: number; hasKey: boolean; pockets: PocketCoin[]; addresses: Partial<Record<PocketCoin, string>> };

export async function loadLink(userId: string): Promise<(SwapLink & { xpubs: Record<string, string>; ciphertext: string | null }) | null> {
  const { data, error } = await supabaseAdmin
    .from("hme_links")
    .select("id, mode, account, xpubs, key_ciphertext")
    .eq("user_id", userId)
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const xpubs = (data.xpubs ?? {}) as Record<string, string>;
  const addresses: Partial<Record<PocketCoin, string>> = {};
  for (const [coin, pub] of Object.entries(xpubs)) {
    try { addresses[coin as PocketCoin] = pocketReceiveAddress(coin as PocketCoin, pub); } catch { /* skip unreadable */ }
  }
  return {
    id: data.id, mode: data.mode, account: data.account, hasKey: Boolean(data.key_ciphertext),
    pockets: Object.keys(addresses) as PocketCoin[], addresses, xpubs, ciphertext: data.key_ciphertext,
  };
}

/** What the Swap page needs to offer sending: no keys, no vaults. */
export async function swapSendContext(userId: string) {
  const link = await loadLink(userId);
  if (!link) return { link: null };
  const { xpubs: _x, ciphertext: _c, ...safe } = link;
  return { link: safe };
}

// ---------- helpers ----------

const hexQty = (n: bigint) => `0x${n.toString(16)}`;

async function ethCall(network: "ethereum" | "bsc" | "base", to: string, data: string): Promise<bigint> {
  const { evmRpc } = await import("@/lib/evm.server");
  const r = await evmRpc<string>(network, "eth_call", [{ to, data }, "latest"]);
  if (!r || r === "0x") throw new Error(`${network} node gave no answer`);
  return BigInt(r);
}

async function tokenDecimals(network: "ethereum" | "bsc" | "base" | "base", token: string): Promise<number> {
  const d = Number(await ethCall(network, token, DECIMALS_CALL));
  if (!Number.isInteger(d) || d < 0 || d > 36) throw new Error("Token decimals unreadable");
  return d;
}

function ltcScript(address: string): Uint8Array | undefined {
  if (!/^ltc1/i.test(address)) return undefined; // base58 L…/M… decoded by the LTC builder itself
  const dec = bech32.decode(address.toLowerCase() as `ltc1${string}`);
  if (dec.prefix !== "ltc" || dec.words[0] !== 0) throw new Error("Unsupported Litecoin vault address");
  const prog = Uint8Array.from(bech32.fromWords(dec.words.slice(1)));
  if (prog.length !== 20 && prog.length !== 32) throw new Error("Unsupported Litecoin vault address");
  return Uint8Array.from([0x00, prog.length, ...prog]);
}

/** Native coins with fewer than 8 decimals need the amount rounded before quoting. */
const NATIVE_DECIMALS: Partial<Record<SendKind, number>> = { xrp: 6, trx: 6, ada: 6 };

function addressOfKey(pocket: PocketCoin, priv: Uint8Array): string {
  if (pocket === "XMR") return moneroAddressFromSeedKey(priv);
  if (pocket === "XLM" || pocket === "TON" || pocket === "SUI") return edAddress(pocket, ed25519.getPublicKey(priv));
  if (pocket === "SOL") return solAddress(ed25519.getPublicKey(priv));
  return addressFor(pocket, secp256k1.getPublicKey(priv, true));
}

function cleanDbError(msg: string): string {
  return msg.replace(/^.*?ERROR:\s*/i, "").trim();
}

type Signed = { txid: string; approveTxid?: string };
type Recorder = (field: "txid" | "approve_txid" | "reset_txid", value: string, raw?: string, nonce?: number) => Promise<void>;

async function signAndBroadcast(
  kind: SendKind, priv: Uint8Array, from: SwapCoin, fromAddress: string, amount: bigint, plan: SendPlan, record: Recorder,
  checkEvmFunds?: (network: string, readBalance: () => Promise<bigint>, amountAndFees: bigint, replace?: boolean) => Promise<void>,
  beforeSign?: () => Promise<void>,
  checkNativeFee?: (amount: number, readBalance: () => Promise<number | null>) => Promise<void>,
): Promise<Signed> {
  switch (kind) {
    case "trc20":
      throw new Error("TRON USDT must use its preflight-before-key send path.");
    case "btc": {
      const { fetchBtcFeeRate, fetchBtcUtxos, broadcastBtcTx } = await import("@/lib/btc/io.server");
      const { buildAndSignBtcTransfer } = await import("@/lib/btc/tx.server");
      const [utxos, feeRate] = await Promise.all([fetchBtcUtxos(fromAddress), fetchBtcFeeRate()]);
      const tx = buildAndSignBtcTransfer({ privateKeyHex: bytesToHex(priv), fromAddress, toAddress: plan.vault, amount: Number(amount) / 1e8, utxos, feeRate, memo: plan.memo });
      await checkNativeFee?.(tx.feeSats/1e8,async()=>readSwapInputBalance(from,fromAddress));
      await record("txid", tx.txid, tx.hex);
      await broadcastBtcTx(tx.hex);
      return { txid: tx.txid };
    }
    case "ltc": {
      const { loadUtxosFor, feeRateFor, broadcastFor } = await import("@/lib/utxo/io.server");
      const { buildAndSignTransfer } = await import("@/lib/txc/tx.server");
      const [utxos, feeRate] = await Promise.all([loadUtxosFor("ltc", fromAddress), feeRateFor("ltc")]);
      const tx = buildAndSignTransfer({
        privateKeyHex: bytesToHex(priv), fromAddress, toAddress: plan.vault, toScript: ltcScript(plan.vault),
        amount: Number(amount) / 1e8, utxos, feeRate, p2pkhVersion: 48, symbol: "LTC", memo: plan.memo,
      });
      await checkNativeFee?.(tx.feeSats/1e8,async()=>readSwapInputBalance(from,fromAddress));
      await record("txid", tx.txid, tx.hex);
      await broadcastFor("ltc", tx.hex);
      return { txid: tx.txid };
    }
    case "doge":
    case "bch":
    case "dash": {
      const fam = kind === "doge" ? "DOGE" : kind === "dash" ? "DASH" : "BCH";
      const { bookUtxos, bookFeeRate, bookBroadcast } = await import("./send-io.server");
      const { buildAndSignUtxoSend } = await import("@/lib/pockets/utxo-sign.server");
      const [utxos, feeRate] = await Promise.all([bookUtxos(fam, fromAddress), bookFeeRate(fam)]);
      const tx = buildAndSignUtxoSend({ family: fam, privateKey: priv, utxos, to: plan.vault, amount, feeRate, memo: plan.memo });
      await checkNativeFee?.(Number(tx.fee)/1e8,async()=>readSwapInputBalance(from,fromAddress));
      await record("txid", tx.txid, tx.hex);
      await bookBroadcast(fam, tx.hex);
      return { txid: tx.txid };
    }
    case "xrp": {
      const { xrpAccount, xrpFeeDrops, xrpReserveDrops, xrpSubmit } = await import("./send-io.server");
      const { signXrpPayment } = await import("@/lib/pockets/xrp-sign.server");
      const drops = amount / 100n;
      const [acct, fee] = await Promise.all([xrpAccount(fromAddress), xrpFeeDrops()]);
      const reserve = await xrpReserveDrops(acct.ownerCount);
      if (acct.balanceDrops < drops + fee + reserve) throw new Error(`Not enough XRP: the XRP Ledger keeps ${Number(reserve) / 1e6} XRP locked as a reserve.`);
      await checkNativeFee?.(Number(fee)/1e6,async()=>readSwapInputBalance(from,fromAddress));
      const tx = signXrpPayment({ privateKey: priv, to: plan.vault, drops, feeDrops: fee, sequence: acct.sequence, lastLedgerSequence: acct.currentLedger + 20, memo: plan.memo });
      await record("txid", tx.hash, tx.hex);
      await xrpSubmit(tx.hex);
      return { txid: tx.hash };
    }
    case "trx": {
      const { tronRefBlock, tronBroadcast, tronSun } = await import("./send-io.server");
      const { signTronTransfer } = await import("@/lib/pockets/tron-sign.server");
      const sun = amount / 100n;
      const [bal, ref] = await Promise.all([tronSun(fromAddress), tronRefBlock()]);
      if (bal < sun + 2_000_000n) throw new Error("Not enough TRX: keep about 2 TRX for TRON's network and memo fees.");
      await checkNativeFee?.(2,async()=>readSwapInputBalance(from,fromAddress));
      const tx = signTronTransfer({ privateKey: priv, to: plan.vault, sun, refBlockNum: ref.number, refBlockId: ref.id, timestamp: Date.now(), memo: plan.memo });
      await record("txid", tx.txid, tx.hex);
      await tronBroadcast(tx.hex);
      return { txid: tx.txid };
    }
    case "sol": {
      const { solBlockhash, solLamports, solSend } = await import("./send-io.server");
      const { signSolTransfer } = await import("@/lib/pockets/sol-sign.server");
      const lamports = amount * 10n;
      const [bal, blockhash] = await Promise.all([solLamports(fromAddress), solBlockhash()]);
      if (bal < lamports + 2_005_000n) throw new Error("Not enough SOL: keep about 0.002 SOL for fees and Solana's account minimum.");
      await checkNativeFee?.(0.002005,async()=>readSwapInputBalance(from,fromAddress));
      const tx = signSolTransfer({ privateKey: priv, to: plan.vault, lamports, recentBlockhash: blockhash, memo: plan.memo });
      await record("txid", tx.signature, tx.base64);
      await solSend(tx.base64);
      return { txid: tx.signature };
    }
    case "ada": {
      const { adaUtxos, adaTtl, adaParams, adaSubmit } = await import("@/lib/pockets/cardano-io.server");
      const { buildCardanoTransfer, ADA_MAX_FEE } = await import("@/lib/pockets/cardano-tx");
      const lovelace = amount / 100n;
      const [utxos, ttl, params] = await Promise.all([adaUtxos(fromAddress), adaTtl(), adaParams()]);
      await checkNativeFee?.(Number(ADA_MAX_FEE)/1e6,async()=>readSwapInputBalance(from,fromAddress));
      const tx = buildCardanoTransfer({ signingKey: priv, fromAddress, toAddress: plan.vault, lovelace, utxos, params, ttl, memo: plan.memo });
      await record("txid", tx.txid, tx.cborHex);
      const id = await adaSubmit(tx.cborHex);
      if (id && id !== tx.txid) throw new Error("Cardano returned a different transaction id. Check the explorer before retrying.");
      return { txid: tx.txid };
    }
    case "evm":
    case "erc20": {
      const network = swapEvmNetwork(from);
      if (!network || !plan.router) throw new Error("No supported network or confirmed router for this coin");
      const { getChain } = await import("@/lib/chains");
      const chain = getChain(network);
      const chainId = chain.evmChainId;
      if (chainId === null) throw new Error("No signing chain id");
      const { estimateGas, sendRawTransaction, suggestFees, evmRpc, evmCallDetailed } = await import("@/lib/evm.server");
      // Every network but Ethereum: the node must prove which chain it is before anything is signed.
      const strict = network !== "ethereum";
      if (strict) {
        const reportedChain = await evmRpc<string>(network, "eth_chainId", []);
        if (!reportedChain || BigInt(reportedChain) !== BigInt(chainId)) throw new Error("The swap node answered for a different network. Nothing was sent.");
      }
      const { signEip1559 } = await import("@/lib/evm/tx.server");
      const keyHex = bytesToHex(priv);
      const { withEvmSignLock } = await import("@/lib/evm/sign-lock.server");
      // Audit LN2: nonce read → broadcast under the pocket's one-send-at-a-time hold.
      const router = plan.router;
      return withEvmSignLock(network, fromAddress, async ({ nextNonce }) => {
      const [fees, ethBalHex] = await Promise.all([
        suggestFees(network), evmRpc<string>(network, "eth_getBalance", [fromAddress, "latest"]),
      ]);
      if (!fees || !ethBalHex) throw new Error(`${chain.name} node unreachable`);
      const ethBal = BigInt(ethBalHex);
      const expiry = BigInt(plan.expiry);
      const sign = (nonce: number, to: string, value: bigint, data: string, gasLimit: bigint) =>
        signEip1559({ privateKeyHex: keyHex, chainId, nonce, ...fees, gasLimit, to, value, data });

      if (kind === "evm") {
        const value = amount * 10n ** 10n;
        const data = depositWithExpiryData(plan.vault, NATIVE_ASSET, value, plan.memo, expiry);
        const est = await estimateGas(network, { from: fromAddress, to: router, data, value: hexQty(value) });
        if (strict && !est) throw new Error(`${chain.name} refused the router deposit test. Nothing was sent.`);
        const gas = est ? (est * 12n) / 10n : 120_000n;
        if (ethBal < value + gas * fees.maxFeePerGas) throw new Error(`Not enough ${chain.nativeSymbol} for the amount plus the ${chain.name} network fee.`);
        await checkEvmFunds?.(network,async () => {
          const current = await evmRpc<string>(network,"eth_getBalance",[fromAddress,"latest"]);
          if (!current) throw new Error("Could not recheck the network fee before signing.");
          return BigInt(current);
        },gas * fees.maxFeePerGas);
        const nonce = await nextNonce();
        const tx = await signWithCurrentSigner(beforeSign,() => sign(nonce, router, value, data, gas));
        await record("txid", tx.hash, tx.raw, nonce);
        await sendRawTransaction(network, tx.raw);
        return { txid: tx.hash };
      }

      const token = tokenContract(from.asset);
      if (!token) throw new Error("No token contract for this swap");
      const decimals = await tokenDecimals(network, token);
      const units = toTokenUnits(amount, decimals);
      const tokenBal = await ethCall(network, token, `0x70a08231${fromAddress.slice(2).toLowerCase().padStart(64, "0")}`);
      if (tokenBal < units) throw new Error(`Not enough ${from.symbol} in your pocket.`);
      const allowance = await ethCall(network, token, allowanceData(fromAddress, router));
      const steps: Array<{ data: string; to: string; gas: bigint; approve: boolean; reset?: boolean }> = [];
      if (allowance < units) {
        // USDT-style tokens refuse to change a non-zero allowance; reset it first.
        if (allowance > 0n) steps.push({ to: token, data: approveData(router, 0n), gas: 80_000n, approve: true, reset: true });
        steps.push({ to: token, data: approveData(router, units), gas: 80_000n, approve: true });
      }
      const deposit = depositWithExpiryData(plan.vault, token, units, plan.memo, expiry);
      // Gas can't be estimated before the approval is mined, so use a fixed, generous limit then.
      const depGas = steps.length ? 200_000n : ((await estimateGas(network, { from: fromAddress, to: router, data: deposit })) ?? 166_667n) * 12n / 10n;
      steps.push({ to: router, data: deposit, gas: depGas, approve: false });
      const totalGas = steps.reduce((s, x) => s + x.gas, 0n);
      if (ethBal < totalGas * fees.maxFeePerGas) throw new Error(`Not enough ${chain.nativeSymbol} in your pocket to pay the ${chain.name} network fee.`);
      await checkEvmFunds?.(network,async () => {
        const current = await evmRpc<string>(network,"eth_getBalance",[fromAddress,"latest"]);
        if (!current) throw new Error("Could not recheck the network fee before signing.");
        return BigInt(current);
      },totalGas * fees.maxFeePerGas,true);
      let approveTxid: string | undefined;
      for (const [stepIndex,st] of steps.entries()) {
        const remainingGas = steps.slice(stepIndex).reduce((sum,step)=>sum+step.gas,0n);
        await checkEvmFunds?.(network,async () => {
          const currentBalance = await evmRpc<string>(network,"eth_getBalance",[fromAddress,"latest"]);
          if (!currentBalance) throw new Error("Could not recheck the network fee before signing.");
          return BigInt(currentBalance);
        },remainingGas*fees.maxFeePerGas,true);
        if (strict && !st.approve) {
          if (plan.expiry - Date.now() / 1000 < MIN_SEND_QUOTE_SECONDS) throw new Error("The swap quote expired while approving the token. No swap deposit was sent.");
          if (await ethCall(network, token, allowanceData(fromAddress, router)) < units) throw new Error("Token permission is not confirmed. No swap deposit was sent.");
          const simulated = await evmCallDetailed(network, { from: fromAddress, to: router, data: st.data });
          if (!simulated?.ok) throw new Error(`${chain.name} refused the router deposit test. No swap deposit was sent.`);
        }
        const nonce = await nextNonce();
        const tx = await signWithCurrentSigner(beforeSign,() => sign(nonce, st.to, 0n, st.data, st.gas));
        await record(st.reset ? "reset_txid" : st.approve ? "approve_txid" : "txid", tx.hash, tx.raw, nonce);
        await sendRawTransaction(network, tx.raw);
        if (strict && st.approve) {
          let confirmed = false;
          for (let attempt = 0; attempt < 10; attempt++) {
            const receipt = await evmRpc<{ status: string; blockNumber: string | null }>(network, "eth_getTransactionReceipt", [tx.hash]);
            if (receipt?.blockNumber) {
              if (receipt.status !== "0x1") throw new Error("Token permission failed. No swap deposit was sent.");
              confirmed = true;
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, 1500));
          }
          if (!confirmed) throw new Error("Token permission is still confirming. No swap deposit was sent; wait before trying again.");
        }
        if (st.approve) approveTxid = tx.hash;
        else return { txid: tx.hash, approveTxid };
      }
      throw new Error("unreachable");
      });
    }
  }
}

/** The protocol can't take this swap right now (no route, paused, a pre-send check failed). Nothing was reserved or sent. */
export class RouteUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RouteUnavailableError";
  }
}

/** The fresh quote is worse than allowed; carries the new expected output so a route can ask the member. */
export class PriceMovedError extends Error {
  constructor(public freshOut: number, message: string) {
    super(message);
    this.name = "PriceMovedError";
  }
}

/** Telegram (if they opted in) plus an always-sent security email: coins left their pocket. */
export async function tellMember(userId: string, telegram: string, emailLines: string[]) {
  try {
    const { notifyUser } = await import("@/lib/telegram.server");
    const { emailSwapPaymentSent } = await import("@/lib/email/send.server");
    await Promise.allSettled([
      notifyUser(userId, "notify_settlement", telegram),
      emailSwapPaymentSent(userId, emailLines, "revoke your trading pocket in HME Wallet right away, then contact support@honest.money."),
    ]);
  } catch (e) {
    console.error("swap alert failed", e);
  }
}

export type SendSwapInput = { from: string; to: string; amount: string; destination: string; shownOut: number; protocol?: Protocol };

/**
 * Decrypt one pocket key, prove it controls `address`, run `fn`, then wipe it.
 * Used by TSD routes for the TSD send and the USDC hand-off to TSD Bridge.
 */
/** The stored link a key belongs to: its row id binds the AWS KMS unlock to that link. */
export type KeyedLink = { id: string; ciphertext: string | null };

export async function withPocketKey<T>(link: KeyedLink, pocket: PocketCoin, address: string, fn: (priv: Uint8Array) => Promise<T>): Promise<T> {
  const ciphertext = link.ciphertext;
  if (!ciphertext) throw new Error("Seeds doesn't hold this pocket's key.");
  let priv: Uint8Array | null = null;
  try {
    const keys = JSON.parse(await decryptDelegatedKey(ciphertext, linkRef(link.id))) as Record<string, string>;
    const xprv = keys[pocket];
    for (const k of Object.keys(keys)) keys[k] = "";
    if (!xprv) throw new Error(`Seeds doesn't hold the ${pocket} key for this pocket.`);
    priv = receivePrivateKey(pocket, xprv);
    // Cardano base addresses also carry the stake key, so check from the account key instead.
    let owns: boolean;
    if (pocket === "ADA") {
      const acct = hex.decode(xprv);
      owns = cardanoBaseAddress(xprvToXpub(acct)) === address;
      acct.fill(0);
    } else owns = addressOfKey(pocket, priv) === address;
    if (!owns) throw new Error("The stored key doesn't match your pocket address. Nothing was sent.");
    return await fn(priv);
  } finally {
    priv?.fill(0);
  }
}

/** A TSD route's THORChain leg: the route was gated when it started; the leg allows more drift (it runs later). */
export type RouteLegOptions = { routeId: string; tolerance: number };

/** Member-started sends only: the session's claims (fresh two-factor) and, on the second call, the Telegram approval. */
export type MemberSendOptions = { claims: unknown; approvalId?: string };

/** Fresh source balance using the coin's canonical network and contract identity. */
export async function readSwapInputBalance(from: SwapCoin, address: string): Promise<number | null> {
  const network = swapEvmNetwork(from);
  if (network) {
    const { fetchTokenBalance } = await import("@/lib/evm.server");
    const token = tokenContract(from.asset);
    return fetchTokenBalance(network,token,address,token ? await tokenDecimals(network,token) : 18);
  }
  const { WITHDRAW_COINS } = await import("@/lib/withdraw/catalog");
  const { readBalance, withdrawalTsdAsset } = await import("@/lib/withdraw/send.server");
  const coin = WITHDRAW_COINS.find(c => withdrawalTsdAsset(c) === from.asset);
  if (!coin) return null;
  const b = await readBalance(coin,address);
  return b.units === null ? null : Number(b.units) / 10 ** coin.decimals;
}

/** Canonical asset identity, including tokens absent from the old trading-leg catalog. */
export async function assertTsdSwapInput(userId: string, from: SwapCoin, address: string, amount: number, exceptRouteId?: string, exceptOwner?: { kind: string; id: string }) {
  const balance = await readSwapInputBalance(from,address);
  const { assertTsdCoinAvailable } = await import("./tsd-holds.server");
  await assertTsdCoinAvailable(userId,from.asset,balance,amount,exceptRouteId,exceptOwner);
  return balance;
}

/** Returned instead of sending when a swap to an outside address is waiting for the member's Telegram tap. */
export type SwapNeedsApproval = { needsApproval: true; approvalId: string; expiresAt: string };

/**
 * Audit C2: a member's own new swap runs its free-coins check and send one at a time per
 * member. TSD-route legs (checked when the route started) and an approved outside swap
 * (already counted as going out) skip the lock.
 */
export async function sendSwapFromPocket(userId: string, isAdmin: boolean, input: SendSwapInput, leg?: RouteLegOptions, member?: MemberSendOptions) {
  if (leg || member?.approvalId) return sendSwapFromPocketUnlocked(userId, isAdmin, input, leg, member);
  const { withPocketSpendLock } = await import("@/lib/set-asides.server");
  return withPocketSpendLock(userId, () => sendSwapFromPocketUnlocked(userId, isAdmin, input, leg, member));
}

async function sendSwapFromPocketUnlocked(userId: string, isAdmin: boolean, input: SendSwapInput, leg?: RouteLegOptions, member?: MemberSendOptions) {
  const from = swapCoin(input.from);
  const to = swapCoin(input.to);
  const protocol: Protocol = input.protocol ?? SEND_PROTOCOL;
  if (!SEND_PROTOCOLS.includes(protocol)) throw new Error("Unknown swap network.");
  const label = PROTOCOL_LABEL[protocol];
  if (!from || !to || from.id === to.id) throw new Error("Pick two different coins.");
  if (!to.protocols.includes(protocol)) throw new Error(`${label} doesn't offer ${to.symbol} on ${to.network}.`);
  if (!destinationValid(to, input.destination)) throw new Error(`That doesn't look like a ${to.network} address (${to.addressHint}).`);
  const src = sendSource(from, protocol);
  if (!src) throw new Error(`Seeds can't send ${from.symbol} on ${from.network} through ${label} yet.`);
  let amount = toBaseUnits(input.amount);
  if (amount == null || amount <= 0n) throw new Error("Enter an amount with at most 8 decimal places.");

  const link = await loadLink(userId);
  let tronTester = isAdmin;
  if (from.asset === USDT_TRON_ASSET || to.asset === USDT_TRON_ASSET) {
    const { hasTesterRole } = await import("@/lib/admin-guard");
    tronTester = await hasTesterRole({ supabase: supabaseAdmin, userId });
    const gate = tronUsdtBlocker(tronTester);
    if (gate) throw new Error(gate);
  }
  // Audit HC1: a chained leg must name a real, approved, in-progress parent owned by this
  // member — checked here before any quote work, and again inside reserve_swap_send.
  if (leg) {
    const { data: parentLive } = await supabaseAdmin.rpc("swap_send_parent_live", { _user_id: userId, _route_id: leg.routeId });
    if (parentLive !== true) throw new Error("This swap step has no approved parent swap. Nothing was sent.");
  }
  // Early, cheap gate (no price yet) so non-pilot members never trigger quotes.
  const early = sendBlocker({ from, to, link, isAdmin: isAdmin || Boolean(leg), amountUsd: 0, protocol });
  if (early) throw new Error(early);

  if (src.kind === "erc20") {
    const network = swapEvmNetwork(from), token = tokenContract(from.asset);
    if (!network || !token) throw new Error("Unsupported swap token network");
    amount = roundTo1e8Units(amount, await tokenDecimals(network, token));
  }
  if (src.kind === "trc20" && amount % 100n !== 0n) throw new Error("USDT on TRON uses at most six decimal places. Nothing was sent.");
  const nd = NATIVE_DECIMALS[src.kind];
  if (nd != null) amount = roundTo1e8Units(amount, nd);
  if (amount <= 0n) throw new Error("Amount too small.");

  const { quoteForSend } = await import("./router.server");
  const { route, plan, inputUsd } = await quoteForSend(protocol, from, to, amount, input.destination);
  if (!leg) requireEthereumMinimum(from.chain === "ETH" || to.chain === "ETH", inputUsd);
  const blocker = sendBlocker({ from, to, link, isAdmin: isAdmin || Boolean(leg), amountUsd: inputUsd, protocol });
  if (blocker) throw new Error(blocker);
  if (!route.ok) throw new RouteUnavailableError(route.error ?? `${label} has no route right now.`);
  if (!plan) throw new RouteUnavailableError(`Not safe to send through ${label} right now: ${route.blockedReason ?? "a safety check failed"}.`);
  if (plan.expiry - Date.now() / 1000 < MIN_SEND_QUOTE_SECONDS) throw new RouteUnavailableError(`${label}'s quote is about to expire. Try again.`);
  if (!requoteOk(input.shownOut, route.expectedOut, leg?.tolerance)) {
    throw new PriceMovedError(route.expectedOut, `The price moved more than ${Math.round((leg?.tolerance ?? 0.01) * 100)}% since you looked (now ${route.expectedOut} ${to.symbol}). Check the new quote and try again.`);
  }
  if (from.evm && !plan.router) throw new Error(`${label} named no confirmed router contract.`);

  const fromAddress = link!.addresses[src.pocket]!;
  await assertTsdSwapInput(userId,from,fromAddress,Number(amount)/1e8,leg?.routeId);

  // Coins set aside for open orders and trades stay put (set-asides.ts). TSD-route legs
  // were checked when their route started.
  {
    const { legForSwapAsset } = await import("@/lib/set-asides");
    const held = legForSwapAsset(from.asset);
    if (held) {
      const { pocketSpendProblem } = await import("@/lib/set-asides.server");
      // An approved outside swap mustn't be blocked by its own "going out" amount (audit C3).
      const why = await pocketSpendProblem(userId, held, Number(amount) / 1e8, { address: fromAddress, network: swapEvmNetwork(from) }, { exceptApprovalId: member?.approvalId, exceptTsdRouteId: leg?.routeId });
      if (why) throw new Error(why);
    }
  }

  // Audit 2026-11-19 H2: paying out anywhere but the member's own pocket is a withdrawal.
  // It needs a fresh two-factor code and a Telegram Approve tap for exactly this send.
  // TSD-route legs (leg set) always pay the member's own pocket and never get here unchecked.
  if (!isOwnPocketDestination(to, link!.addresses, input.destination)) {
    if (leg || !member) throw new Error("This swap can only pay out to your own pocket. Nothing was sent.");
    {
      const { tradingFrozenReason } = await import("@/lib/settle/confirm.server");
      const frozen = await tradingFrozenReason(userId);
      if (frozen) throw new Error(`${frozen} Swaps to an outside address are paused too. Nothing was sent.`);
    }
    const amountCoins = Number(amount) / 1e8;
    const { spendApproval, requestSendApproval } = await import("@/lib/pocket-send/approvals.server");
    if (!member.approvalId) {
      const { hasTwoFactor } = await import("@/lib/two-factor.server");
      const { freshTwoFactor } = await import("@/lib/two-factor");
      const { data: prof } = await supabaseAdmin.from("profiles").select("telegram_verified").eq("id", userId).maybeSingle();
      const problem = outsideSwapProblem({
        twoFactorOn: await hasTwoFactor(userId),
        fresh: freshTwoFactor(member.claims as never, Math.floor(Date.now() / 1000)),
        telegramVerified: prof?.telegram_verified === true || await (await import("@/lib/approval-pin/method.server")).canApproveSends(userId),
      });
      if (problem) throw new Error(problem);
      const ap = await requestSendApproval({
        userId, linkId: link!.id, purpose: "swap_out", refId: crypto.randomUUID(), leg: from.id, asset: from.symbol,
        amount: amountCoins, from: fromAddress, to: input.destination,
        what: `Swap to about ${route.expectedOut} ${to.symbol} (${to.network}) via ${label}, paid to an outside address`,
        meta: { from: from.id, to: to.id, protocol, shownOut: input.shownOut },
      });
      return { needsApproval: true, approvalId: ap.id, expiresAt: ap.expires_at } satisfies SwapNeedsApproval;
    }
    // Consumed atomically with its operation below; no approval-to-reservation gap.
  } else if (!leg) {
    // Bobby, Dec 2 2026: every swap needs the owner's one approval (Telegram tap / PIN, per their
    // choice), own-pocket THORChain/Maya swaps included. No fresh 2FA code: the coins stay theirs.
    if (!member) throw new Error("This swap needs your approval. Nothing was sent.");
    const amountCoins = Number(amount) / 1e8;
    const { spendApproval, requestSendApproval } = await import("@/lib/pocket-send/approvals.server");
    if (!member.approvalId) {
      const { canApproveSends } = await import("@/lib/approval-pin/method.server");
      if (!(await canApproveSends(userId))) throw new Error("Connect Telegram or set a Seeds PIN in Account → Security to approve swaps. Nothing was sent.");
      const ap = await requestSendApproval({
        userId, linkId: link!.id, purpose: "swap_out", refId: crypto.randomUUID(), leg: from.id, asset: from.symbol,
        amount: amountCoins, from: fromAddress, to: input.destination,
        what: `Swap to about ${route.expectedOut} ${to.symbol} (${to.network}) via ${label}, paid to your own pocket`,
        meta: { from: from.id, to: to.id, protocol, shownOut: input.shownOut },
      });
      return { needsApproval: true, approvalId: ap.id, expiresAt: ap.expires_at } satisfies SwapNeedsApproval;
    }
    // Consumed atomically with its operation below; no approval-to-reservation gap.
  }
  if (!leg) { const { assertSwapLaneFree, coinLane } = await import("@/lib/swap/lanes.server"); const lanes = await import("@/lib/swap/lanes"); void coinLane; await assertSwapLaneFree(userId, { kind: "send", lanes: [lanes.assetLane(from.asset), lanes.assetLane(to.asset)].filter((x): x is string => !!x) }); }
  const reserveArgs = {
    _user_id: userId, _link_id: link!.id, _protocol: protocol, _pocket: src.pocket, _from_asset: from.asset, _to_asset: to.asset,
    _amount_in: Number(amount) / 1e8, _amount_usd: Math.round(inputUsd! * 100) / 100, _expected_out: route.expectedOut, _min_out: route.minOut ?? 0,
    _from_address: fromAddress, _destination: input.destination, _vault: plan.vault, _router: plan.router ?? "", _memo: plan.memo,
    // A TSD route's leg was already held to its route's limits when the route started.
    _per_swap_max_usd: swapLimitsFor(isAdmin || Boolean(leg)).perSwapUsd, _daily_max_usd: swapLimitsFor(isAdmin || Boolean(leg)).dailyUsd, _route_id: leg?.routeId,
  };
  const isTsdChild = leg ? Boolean((await supabaseAdmin.from("tsd_routes").select("id").eq("id",leg.routeId).eq("user_id",userId).maybeSingle()).data) : false;
  const { observeAssetCapacity, abortObservedCapacity } = await import("@/lib/capacity.server");
  const observed = isTsdChild ? [] : await observeAssetCapacity(userId,[{
    phase:"input",asset:from.asset,address:fromAddress,amount:Number(amount)/1e8,
    readBalance:()=>readSwapInputBalance(from,fromAddress),
  }]);
  const reserveWithCapacity = {...reserveArgs,...(!isTsdChild ? {_capacity:observed} : {})};
  let rowId: string;
  let signerToken: string | undefined;
  let signerUntil: string | undefined;
  try {
  if (!leg && member?.approvalId) {
    const { data, error } = await supabaseAdmin.rpc("reserve_approved_swap_capacity", {
      _approval: member.approvalId, _args: reserveWithCapacity as never,
      _meta: { from: from.id, to: to.id, protocol, shownOut: input.shownOut },
    });
    const result = data as { id?: string; created?: boolean; token?: string; until?: string } | null;
    if (error || !result?.id) throw new Error(cleanDbError(error?.message ?? "Could not reserve the approved swap."));
    rowId = result.id;
    if (!result.created) {
      await abortObservedCapacity(userId,observed);
      const { data: old, error: readError } = await supabaseAdmin.from("swap_sends").select("id,txid,status,expected_out,min_out,protocol").eq("id", rowId).eq("user_id", userId).single();
      if (readError || !old) throw new Error("Could not read the earlier approved swap. Do not start another payment.");
      if (!old.txid) throw new Error("Your approved swap already has a payment operation. Its original evidence needs review; no new signature was made.");
      return { needsApproval: false as const, id: rowId, txid: old.txid, expectedOut: Number(old.expected_out), minOut: Number(old.min_out), protocol };
    }
    signerToken = result.token; signerUntil = result.until;
  } else {
    const { data, error } = await supabaseAdmin.rpc("reserve_swap_send_capacity", { _args: reserveWithCapacity });
    const result = data as { id?: string; token?: string; until?: string } | null;
    if (error || !result?.id) throw new Error(cleanDbError(error?.message ?? "Could not reserve this swap."));
    rowId = result.id; signerToken = result.token; signerUntil = result.until;
  }
  } catch (error) {
    await abortObservedCapacity(userId,observed);
    throw error;
  }
  if (!signerToken || !signerUntil || Date.parse(signerUntil)<=Date.now()) throw new Error("This swap has no current signer. Nothing was signed.");

  const renewSigner = async () => {
    const { data, error } = await supabaseAdmin.rpc("assign_swap_signer", { _id: rowId, _owner: signerToken });
    const renewed = data as { token?: string; until?: string } | null;
    if (error || renewed?.token !== signerToken || !renewed.until || Date.parse(renewed.until) <= Date.now()) {
      throw new Error("This swap's signing permission ended before the next signature. Nothing new was broadcast; its saved evidence needs review.");
    }
    signerUntil = renewed.until;
  };

  const update = async (patch: Record<string, unknown>) => {
    const { data, error: e } = await supabaseAdmin.from("swap_sends").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", rowId).eq("signing_token",signerToken).eq("status","signing").select("id");
    if (e) throw new Error(`Could not record the swap: ${e.message}`);
    if (!data?.length) throw new Error("This swap was closed while preparing the payment. Its saved evidence is retained.");
  };
  let recordedTxid = false;
  let recordedArtifact = false;
  const record: Recorder = async (field, value, raw, nonce) => {
    await assertTsdSwapInput(userId,from,fromAddress,Number(amount)/1e8,leg?.routeId,{kind:"swap_send",id:rowId});
    if (raw) {
      const { data: saved, error: saveError } = await supabaseAdmin.rpc("record_swap_payment_owned", {
        _id: rowId, _owner: signerToken, _step: field, _txid: value, _raw: raw,
        _network: swapEvmNetwork(from) ?? from.chain.toLowerCase(), _from: fromAddress,
        _expires: new Date(plan.expiry * 1000).toISOString(), ...(nonce === undefined ? {} : { _nonce: nonce }),
      });
      if (saveError || saved !== true) throw new Error("Could not safely record this signed swap payment. Nothing was broadcast.");
    } else {
      if (leg) throw new Error("This swap child cannot save recoverable payment evidence. Nothing was broadcast.");
      await update({ [field]: value });
    }
    recordedArtifact = true;
    if (field === "txid") recordedTxid = true;
  };

  try {
    if (!link?.ciphertext) throw new Error("Seeds doesn't hold this pocket's key.");
    await assertTsdSwapInput(userId,from,fromAddress,Number(amount)/1e8,leg?.routeId,{kind:"swap_send",id:rowId});
    let sent: Signed;
    if (src.kind === "trc20") {
      const { sendUsdtTron } = await import("@/lib/pockets/tron-usdt.server");
      const txid = await sendUsdtTron(link, fromAddress, plan.vault, amount / 100n, async (id) => record("txid", id), tronTester, plan.memo, { userId, kind: isTsdChild ? "tsd_route" : "swap_send", id: isTsdChild ? leg!.routeId : rowId });
      sent = { txid };
    } else {
    sent = await withPocketKey(link,src.pocket,fromAddress,priv => signAndBroadcast(src.kind, priv, from, fromAddress, amount, plan, record,async (network,readBalance,needed,replace) => {
      const { tsdEvmAsset } = await import("./tsd-holds");
      const { getChain } = await import("@/lib/chains");
      const chain = getChain(swapEvmNetwork(from)!);
      const asset = tsdEvmAsset(network,chain.nativeSymbol,null);
      if (!asset) return;
      if (isTsdChild) {
        const balance = await readBalance();
        const { assertTsdCoinAvailable } = await import("./tsd-holds.server");
        await assertTsdCoinAvailable(userId,asset,Number(balance)/1e18,Number(needed)/1e18,leg?.routeId);
        return;
      }
      const { acquireAssetCapacity } = await import("@/lib/capacity.server");
      await acquireAssetCapacity(userId,{kind:"swap_send",id:rowId},[{
        phase:`fee_${network}`,asset,address:fromAddress,amount:Number(needed)/1e18,replace,
        readBalance:async()=>Number(await readBalance())/1e18,
      }]);
    },renewSigner,async (feeAmount,readBalance)=>{
      const { acquireAssetCapacity } = await import("@/lib/capacity.server");
      await acquireAssetCapacity(userId,{kind:isTsdChild?"tsd_route":"swap_send",id:isTsdChild?leg!.routeId:rowId},[{
        phase:isTsdChild?`fee_child_${src.kind}`:`fee_${src.kind}`,asset:from.asset,address:fromAddress,amount:feeAmount,readBalance,
      }]);
    }));
    }
    await update({ status: "sent", txid: sent.txid, approve_txid: sent.approveTxid ?? null });
    void tellMember(userId, `Swap sent: ${Number(amount) / 1e8} ${from.symbol} → about ${route.expectedOut} ${to.symbol} via ${label}. Tx ${sent.txid}`, [
      `Sent ${Number(amount) / 1e8} ${from.symbol} (${from.network}) from your trading pocket`,
      `Expected about ${route.expectedOut} ${to.symbol} to ${input.destination}; refund instead if it would be under ${route.minOut ?? "the limit"}`,
      `Network transaction ${sent.txid}`,
    ]);
    return { needsApproval: false as const, id: rowId, txid: sent.txid, expectedOut: route.expectedOut, minOut: route.minOut, protocol };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // A txid we stored may still have reached the network if the broadcast timed out.
    await supabaseAdmin.from("swap_sends").update({ status: recordedArtifact ? "unknown" : "failed", error: msg.slice(0, 500), updated_at: new Date().toISOString() }).eq("id", rowId).eq("signing_token",signerToken).in("status",["signing","unknown"]);
    throw new Error(recordedArtifact ? recordedTxid
      ? `The network didn't confirm it received the swap (${msg}). We'll keep checking — don't retry yet.`
      : `Token permission was signed and saved, but no swap deposit was recorded (${msg}). Its exact evidence is retained for review; do not start a replacement.` : msg);
  }
}

/** Check THORChain / Maya for progress on this member's open swaps (at most 5, every 30s each). */
export async function refreshSwapSends(userId: string) {
  // SS1: a "preparing the payment" step whose signer died must not wait for the member's next swap to be closed.
  // The database decides: nothing signed or saved -> failed; any hash or evidence -> unknown (held for review).
  const { error: sweepError } = await supabaseAdmin.rpc("close_expired_swap_signers", { _user_id: userId });
  if (sweepError) console.error("expired swap signer sweep failed", sweepError.message);
  const { recoverSwapPayments } = await import("./swap-recovery.server");
  await recoverSwapPayments(userId);
  const stale = new Date(Date.now() - 30_000).toISOString();
  const { data } = await supabaseAdmin
    .from("swap_sends")
    .select("id, txid, status, protocol, to_asset, from_asset, parent_id")
    .eq("user_id", userId)
    .in("status", ["sent", "unknown"])
    .not("txid", "is", null)
    .or(`checked_at.is.null,checked_at.lt.${stale}`)
    .order("created_at", { ascending: false })
    .limit(5);
  if (!data?.length) return;
  const { protocolTxStatus } = await import("./router.server");
  await Promise.all(data.map(async (r) => {
    const p: Protocol = r.protocol === "maya" ? "maya" : "thorchain";
    const s = (await protocolTxStatus(p, thorTxId(r.txid!))) as ThorTxStatus & { tx?: unknown } | null;
    const seen = Boolean(s && (s.tx || s.stages?.inbound_observed?.completed));
    // Maya also lists CACAO payouts on its own chain: only a payout on the coin's chain is delivery.
    const prog = swapProgress(s, p === "maya" ? r.to_asset.split(".")[0] : undefined);
    const status = prog.status !== "sent" ? prog.status : seen ? "sent" : r.status;
    await supabaseAdmin.from("swap_sends").update({ status, out_txid: prog.outTxid, checked_at: new Date().toISOString() }).eq("id", r.id);
    if (status !== r.status && (status === "done" || status === "refunded")) {
      const { notifyUser } = await import("@/lib/telegram.server");
      void notifyUser(userId, "notify_settlement", status === "done"
        ? `Swap delivered by ${PROTOCOL_LABEL[p]}. Tx ${prog.outTxid ?? r.txid}`
        : `${PROTOCOL_LABEL[p]} refunded your swap (price protection or a network issue). Refund tx ${prog.outTxid ?? "pending"}`);
      if (status === "refunded" && !r.parent_id) {
        const { alertSwapStopped } = await import("@/lib/swap/stop-alert.server");
        void alertSwapStopped({ userId, id: r.id, what: `${r.from_asset} → ${r.to_asset}`, was: r.status, now: "refunded", why: `${PROTOCOL_LABEL[p]} refunded it. Refund tx ${prog.outTxid ?? "pending"}`, tellMember: false });
      }
    }
  }));
}

export async function listSwapSends(userId: string) {
  const { data, error } = await supabaseAdmin
    .from("swap_sends")
    .select("id, protocol, from_asset, to_asset, amount_in, amount_usd, expected_out, min_out, destination, txid, approve_txid, out_txid, status, error, created_at, checked_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(40);
  if (error) throw new Error(error.message);
  // A TSD swap's THORChain step is shown inside that TSD swap, not as a second swap.
  const { data: legs, error: legErr } = await supabaseAdmin
    .from("tsd_routes")
    .select("swap_send_id")
    .eq("user_id", userId)
    .not("swap_send_id", "is", null);
  if (legErr) throw new Error(legErr.message);
  // A two-step swap's THORChain/Maya hop is shown inside that swap too.
  const { data: hops, error: hopErr } = await supabaseAdmin
    .from("two_step_swaps")
    .select("swap_send_id, leg2_swap_send_id")
    .eq("user_id", userId);
  if (hopErr) throw new Error(hopErr.message);
  const legIds = new Set([
    ...(legs ?? []).map((l) => l.swap_send_id),
    ...(hops ?? []).flatMap((h) => [h.swap_send_id, h.leg2_swap_send_id]).filter(Boolean),
  ]);
  return (data ?? []).filter((s) => !legIds.has(s.id)).slice(0, 20);
}
