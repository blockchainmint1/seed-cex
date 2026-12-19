/**
 * Network I/O for withdrawals: check a destination, read a pocket balance, and sign + broadcast
 * one plain transfer for any coin in catalog.ts. Server only. Nothing here decides whether a
 * withdrawal may happen (withdraw.server.ts does); the key is opened last and wiped after.
 */
import { bech32 } from "@scure/base";
import { bytesToHex } from "@noble/hashes/utils.js";
import { getChain, omniLegAsset } from "@/lib/chains";
import { EVM_MAX_FEE, EVM_NATIVE, type WithdrawCoin } from "./catalog";
import type { EdSendMeta } from "@/lib/pockets/ed-send-rules";
import { USDT_TRON_ASSET } from "@/lib/pockets/tron-usdt";
import { solSplToken } from "@/lib/pockets/solana-spl";

type Link = { id: string; ciphertext: string | null; xpubs?: Record<string, string> };

function evmAsset(c: WithdrawCoin) {
  const chain = getChain(c.evmChain!);
  const asset = chain.assets.find((a) => a.symbol === c.symbol);
  if (!asset) throw new Error(`${c.symbol} isn't listed on ${chain.name}.`);
  if (asset.decimals !== c.decimals) throw new Error(`${c.symbol} decimals mismatch on ${chain.name}.`);
  return { chain, asset };
}

export function withdrawalTsdAsset(c: WithdrawCoin) {
  if (c.kind === "evm") {
    const { asset } = evmAsset(c);
    // Canonical identity, never a shared ticker across networks/contracts.
    const code = ({ethereum:"ETH",base:"BASE",bsc:"BSC",hyperevm:"HYPE",avalanche:"AVAX",pulsechain:"PULSE"} as Record<string,string>)[c.evmChain!];
    return code ? `${code}.${asset.symbol}${asset.contract ? `-${asset.contract}` : ""}` : null;
  }
  if (c.kind === "sol_spl") return solSplToken(c.symbol)?.asset ?? null;
  if (c.kind === "omni") return "TSD";
  if (c.kind === "utxo" && c.utxoChain === "txc") return "TXC";
  if (c.kind === "tron_usdt") return USDT_TRON_ASSET;
  if (c.kind === "xlm") return "XLM.XLM";
  if (c.kind === "ton") return "TON.TON";
  if (c.kind === "sui") return "SUI.SUI";
  if (c.kind === "ton_usdt") return "TON.USDT";
  if (c.kind === "xmr") return "XMR.XMR";
  if (c.utxoChain === "txc") return "TXC";
  if (c.utxoChain === "isk") return "ISK";
  return c.addressAsset ?? null;
}

/** Why `to` is not a safe destination for this coin, or null. */
export async function destinationProblem(c: WithdrawCoin, to: string, own: string): Promise<string | null> {
  const t = to.trim();
  if (!t) return "Enter the address to send to.";
  if (c.kind === "tron_usdt") {
    const { tronUsdtDestinationProblem } = await import("@/lib/pockets/tron-usdt");
    return tronUsdtDestinationProblem(t, own);
  }
  if (c.kind === "sol_spl") {
    const { solSplDestinationProblem } = await import("@/lib/pockets/solana-spl");
    const why = solSplDestinationProblem(t, own);
    if (why) return why;
    try {
      const { solSplDestinationAccountProblem } = await import("@/lib/pockets/solana-spl.server");
      return await solSplDestinationAccountProblem(t);
    } catch { return "Solana couldn't check that destination. Try again later; nothing was sent."; }
  }
  if (t === own || t.toLowerCase() === own.toLowerCase()) return "That's your trading pocket's own address.";
  if (c.kind === "xlm" || c.kind === "ton" || c.kind === "sui" || c.kind === "ton_usdt") {
    try {
      const { xlmDecodeAddress, validSuiAddress } = await import("@/lib/pockets/ed25519-chains");
      if (c.kind === "xlm") {
        xlmDecodeAddress(t);
        const { stellarDestinationProblem } = await import("@/lib/pockets/ed-send.server");
        try { return await stellarDestinationProblem(t); }
        catch { return "Stellar couldn't check whether that address requires a memo. Try again later."; }
      }
      if (c.kind === "sui" && (!validSuiAddress(t) || /^0x0+$/.test(t))) throw new Error("Use a full Sui mainnet address, not the zero address.");
      if (c.kind === "ton" || c.kind === "ton_usdt") {
        const { tonDestination } = await import("@/lib/pockets/ton-tx");
        if (tonDestination(t).equals(tonDestination(own))) return "That's your trading pocket's own address.";
      }
      return null;
    } catch { return `That isn't a supported ${c.networkLabel} address (${c.addressHint}).`; }
  }
  if (c.kind === "evm") {
    if (!/^0x[0-9a-fA-F]{40}$/.test(t)) return `That isn't a ${c.networkLabel} address. It should start with 0x and have 40 more letters/numbers.`;
    if (/^0x0{40}$/i.test(t)) return "That's the empty (burn) address — coins sent there are gone.";
    const { asset } = evmAsset(c);
    if (asset.contract && t.toLowerCase() === asset.contract.toLowerCase()) return `That's the ${c.symbol} contract itself. Coins sent there can't be recovered.`;
    const { isValidEvmAddress } = await import("@/lib/evm/tx.server");
    return isValidEvmAddress(t) ? null : `That isn't a valid ${c.networkLabel} address (check the capital letters).`;
  }
  if (c.kind === "utxo" && c.utxoChain !== "ltc") {
    const { isValidUtxoAddress } = await import("@/lib/utxo/io.server");
    return isValidUtxoAddress(c.utxoChain!, t) ? null : `That isn't a ${c.networkLabel} address.`;
  }
  if (c.kind === "xmr") {
    const { isMoneroAddress } = await import("@/lib/monero/rules");
    return isMoneroAddress(t) ? null : "That isn't a Monero address (it starts with 4 or 8 and is 95 characters).";
  }
  if (c.kind === "omni") {
    const { isValidUtxoAddress } = await import("@/lib/utxo/io.server");
    return isValidUtxoAddress("txc", t) ? null : "That isn't a TEXITcoin address. TSD goes to a TEXITcoin address.";
  }
  const { swapCoinByAsset } = await import("@/lib/xchain/assets");
  const { destinationValid } = await import("@/lib/xchain/safety");
  const sc = swapCoinByAsset(c.addressAsset!);
  if (!sc) throw new Error(`No address rules for ${c.symbol}.`);
  return destinationValid(sc, t) ? null : `That isn't a ${c.networkLabel} address (${c.addressHint}).`;
}

export type Balance = { units: bigint | null; feeUnits: bigint | null };

async function evmRaw(chain: string, contract: string | null, address: string): Promise<bigint | null> {
  const { evmRpc } = await import("@/lib/evm.server");
  const hex = contract
    ? await evmRpc<string>(chain as never, "eth_call", [{ to: contract, data: `0x70a08231${address.toLowerCase().replace(/^0x/, "").padStart(64, "0")}` }, "latest"])
    : await evmRpc<string>(chain as never, "eth_getBalance", [address, "latest"]);
  if (hex == null) return null;
  return hex === "0x" ? 0n : BigInt(hex);
}

const coinsToSats = (n: number) => BigInt(Math.round(n * 1e8));

/** Live spendable balance of the coin at the pocket address, plus the fee coin when it differs. */
export async function readBalance(c: WithdrawCoin, address: string): Promise<Balance> {
  try {
    switch (c.kind) {
      case "xlm":
      case "ton":
      case "sui": {
        const { readEdSpendable } = await import("@/lib/pockets/ed-send.server");
        const u = await readEdSpendable(c.pocket as "XLM" | "TON" | "SUI", address);
        return { units: u, feeUnits: u };
      }
      case "ton_usdt": {
        const { readUsdtTonSpendable } = await import("@/lib/pockets/ton-usdt.server");
        return await readUsdtTonSpendable(address);
      }
      case "tron_usdt": {
        const { readUsdtTronSpendable } = await import("@/lib/pockets/tron-usdt.server");
        return await readUsdtTronSpendable(address);
      }
      case "evm": {
        const { asset } = evmAsset(c);
        const [bal, gas] = await Promise.all([evmRaw(c.evmChain!, asset.contract, address), asset.contract ? evmRaw(c.evmChain!, null, address) : Promise.resolve(null)]);
        return { units: bal, feeUnits: asset.contract ? gas : bal };
      }
      case "omni": {
        const { fetchOmniBalance } = await import("@/lib/omni.server");
        const { loadUtxosFor } = await import("@/lib/utxo/io.server");
        const [omni, utxos] = await Promise.all([fetchOmniBalance(address, omniLegAsset("tsd").propertyId), loadUtxosFor("txc", address).catch(() => null)]);
        if (!omni.online) return { units: null, feeUnits: null };
        return { units: coinsToSats(omni.balance), feeUnits: utxos ? coinsToSats(utxos.reduce((s, u) => s + u.amount, 0)) : null };
      }
      case "utxo": {
        const { loadUtxosFor } = await import("@/lib/utxo/io.server");
        const utxos = await loadUtxosFor(c.utxoChain!, address);
        const u = coinsToSats(utxos.reduce((s, x) => s + x.amount, 0));
        return { units: u, feeUnits: u };
      }
      case "btc": {
        const { fetchBtcUtxos } = await import("@/lib/btc/io.server");
        const u = coinsToSats((await fetchBtcUtxos(address)).reduce((s, x) => s + x.amount, 0));
        return { units: u, feeUnits: u };
      }
      case "doge":
      case "bch":
      case "dash": {
        const { bookUtxos } = await import("@/lib/xchain/send-io.server");
        const u = (await bookUtxos(c.kind === "doge" ? "DOGE" : c.kind === "dash" ? "DASH" : "BCH", address)).reduce((s, x) => s + x.value, 0n);
        return { units: u, feeUnits: u };
      }
      case "xrp": {
        const { xrpAccount } = await import("@/lib/xchain/send-io.server");
        const a = await xrpAccount(address);
        return { units: a.balanceDrops, feeUnits: a.balanceDrops };
      }
      case "trx": {
        const { tronSun } = await import("@/lib/xchain/send-io.server");
        const u = await tronSun(address);
        return { units: u, feeUnits: u };
      }
      case "sol": {
        const { solLamports } = await import("@/lib/xchain/send-io.server");
        const u = await solLamports(address);
        return { units: u, feeUnits: u };
      }
      case "sol_spl": {
        const { readSolSplSpendable } = await import("@/lib/pockets/solana-spl.server");
        return readSolSplSpendable(address, c.symbol as "USDC" | "USDT");
      }
      case "ada": {
        const { adaLovelace } = await import("@/lib/pockets/cardano-io.server");
        const u = await adaLovelace(address);
        return { units: u, feeUnits: u };
      }
      case "xmr": {
        // Live unlocked balance from the member's watch wallet on Seeds' Monero server.
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data } = await supabaseAdmin.from("monero_wallets").select("link_id").eq("address", address).eq("status", "ready").limit(1).maybeSingle();
        if (!data) return { units: null, feeUnits: null };
        const { liveUnlocked } = await import("@/lib/monero/wallet.server");
        const u = await liveUnlocked(data.link_id);
        return { units: u, feeUnits: u };
      }
    }
  } catch (e) {
    console.error("[withdraw] balance read failed", c.key, e instanceof Error ? e.message : e);
    return { units: null, feeUnits: null };
  }
}

function ltcScript(address: string): Uint8Array | undefined {
  if (!/^ltc1/i.test(address)) return undefined;
  const dec = bech32.decode(address.toLowerCase() as `ltc1${string}`);
  if (dec.prefix !== "ltc" || dec.words[0] !== 0) throw new Error("Unsupported Litecoin address");
  const prog = Uint8Array.from(bech32.fromWords(dec.words.slice(1)));
  if (prog.length !== 20 && prog.length !== 32) throw new Error("Unsupported Litecoin address");
  return Uint8Array.from([0x00, prog.length, ...prog]);
}

/** Called with the transaction id before broadcast where the network allows it. */
export type Recorder = (txid: string, meta?: EdSendMeta, raw?: string) => Promise<void>;

/**
 * Sign and broadcast one transfer of `units` from the pocket at `from` to `to`.
 * Re-reads balances and fees first and refuses (nothing sent) if the pocket can't cover them.
 */
export async function sendWithdrawal(c: WithdrawCoin, link: Link, from: string, to: string, units: bigint, record: Recorder, destinationTag?: number | null, tester = false, comment = "", capacity?: { kind: string; id: string }): Promise<string> {
  if (!capacity) throw new Error("This payment has no capacity owner. Nothing was sent.");
  const { withPocketKey } = await import("@/lib/xchain/send.server");
  const coins = Number(units) / 10 ** c.decimals;
  const assetId = withdrawalTsdAsset(c);
  if (!assetId) throw new Error("This payment has no canonical capacity asset. Nothing was sent.");
  let capacityUserId = "";
  const reserveFee = async (phase: string, asset: string, amount: number, read: () => Promise<number | null>) => {
    const { acquireAssetCapacity } = await import("@/lib/capacity.server");
    await acquireAssetCapacity(capacityUserId,capacity,[{phase,asset,address:from,amount,readBalance:read}]);
  };
  if (assetId) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: owner, error: ownerError } = await supabaseAdmin.from("hme_links").select("user_id").eq("id",link.id).single();
    if (ownerError || !owner) throw new Error("Could not verify this payment's owner. Nothing was sent.");
    capacityUserId = owner.user_id;
    const { acquireAssetCapacity } = await import("@/lib/capacity.server");
    await acquireAssetCapacity(owner.user_id,capacity,[{
      phase:"input",asset:assetId,address:from,amount:coins,
      readBalance:async()=>{
        const b = await readBalance(c,from);
        return b.units===null ? null : Number(b.units)/10**c.decimals;
      },
    }]);
    const { assertTsdLinkSpend } = await import("@/lib/xchain/tsd-holds.server");
    await assertTsdLinkSpend(link.id,assetId,await readBalance(c,from).then(b=>b.units===null ? null : Number(b.units)/10**c.decimals),coins,undefined,capacity);
  }
  switch (c.kind) {
    case "xlm":
    case "ton":
    case "sui": {
      const { sendEdNative } = await import("@/lib/pockets/ed-send.server");
      const { ED_FEE_CAP } = await import("@/lib/pockets/ed-send-rules");
      const chain = c.pocket as "XLM" | "TON" | "SUI";
      if (assetId && chain !== "TON") await reserveFee("fee_native",assetId,Number(ED_FEE_CAP[chain])/10**c.decimals,async()=>{
        const current = await readBalance(c,from);
        return current.units===null ? null : Number(current.units)/10**c.decimals;
      });
      return sendEdNative(chain, link, from, to, units, record, tester, { userId: capacityUserId, kind: capacity.kind, id: capacity.id });
    }
    case "ton_usdt": {
      const { sendUsdtTon } = await import("@/lib/pockets/ton-usdt.server");
      return sendUsdtTon(link, from, to, units, record, comment, { userId: capacityUserId, kind: capacity.kind, id: capacity.id });
    }
    case "tron_usdt": {
      const { sendUsdtTron } = await import("@/lib/pockets/tron-usdt.server");
      return sendUsdtTron(link, from, to, units, record, tester, "", { userId: capacityUserId, kind: capacity.kind, id: capacity.id });
    }
    case "evm": {
      const { chain, asset } = evmAsset(c);
      const id = c.evmChain!;
      const { estimateGas, sendRawTransaction, suggestFees } = await import("@/lib/evm.server");
      const { erc20TransferData, signEip1559 } = await import("@/lib/evm/tx.server");
      // Audit LN2b: same per-pocket signing lease as the swap engines, nonce read → broadcast.
      const { withEvmSignLock } = await import("@/lib/evm/sign-lock.server");
      return withEvmSignLock(id, from, async ({ nextNonce }) => {
        const [bal, gasBal, nonce, fees] = await Promise.all([
          evmRaw(id, asset.contract, from), asset.contract ? evmRaw(id, null, from) : Promise.resolve(null), nextNonce(), suggestFees(id),
        ]);
        if (bal == null || !fees) throw new Error(`${chain.name} couldn't be read. Nothing was sent.`);
        const target = asset.contract ?? to;
        const data = asset.contract ? erc20TransferData(to, units) : "0x";
        const value = asset.contract ? 0n : units;
        const est = await estimateGas(id, { from, to: target, data, value: `0x${value.toString(16)}` });
        if (est == null) throw new Error(`${chain.name} refused to estimate this send (not enough balance?). Nothing was sent.`);
        const gasLimit = (est * 12n) / 10n;
        const feeWei = gasLimit * fees.maxFeePerGas;
        const native = EVM_NATIVE[id] ?? chain.nativeSymbol;
        if (Number(feeWei) / 1e18 > (EVM_MAX_FEE[id] ?? 0)) throw new Error(`${chain.name} network fees are unusually high right now. Nothing was sent — ask again later.`);
        if (bal < units) throw new Error(`Your pocket no longer holds ${coins} ${c.symbol}. Nothing was sent.`);
        const gasHave = asset.contract ? (gasBal ?? 0n) : bal - units;
        if (gasHave < feeWei) throw new Error(`Not enough ${native} left in your pocket on ${chain.name} for the network fee. Nothing was sent.`);
        const { tsdEvmAsset } = await import("@/lib/xchain/tsd-holds");
        const feeAsset = tsdEvmAsset(id,chain.nativeSymbol,null);
        if (feeAsset) {
          await reserveFee(`fee_${id}`,feeAsset,Number(feeWei)/1e18,async()=>{
            const current = await evmRaw(id,null,from);
            return current===null ? null : Number(current)/1e18;
          });
          const { assertTsdLinkSpend } = await import("@/lib/xchain/tsd-holds.server");
          await assertTsdLinkSpend(link.id,feeAsset,Number(gasHave)/1e18,Number(feeWei)/1e18,undefined,capacity);
        }
        const signed = await withPocketKey(link, "EVM", from, async (priv) =>
          signEip1559({ privateKeyHex: bytesToHex(priv), chainId: chain.evmChainId!, nonce, ...fees, gasLimit, to: target, value, data }));
        if (signed.from.toLowerCase() !== from.toLowerCase()) throw new Error("The stored key doesn't match your pocket address. Nothing was sent.");
        await record(signed.hash, undefined, signed.raw);
        await sendRawTransaction(id, signed.raw);
        return signed.hash;
      });
    }
    case "omni": {
      const b = await readBalance(c,from);
      const { assertTsdLinkSpend } = await import("@/lib/xchain/tsd-holds.server");
      const { MAX_SEND_FEE } = await import("@/lib/utxo/fee-cap");
      await reserveFee("fee_txc","TXC",MAX_SEND_FEE.txc,async()=>{
        const current = await readBalance(c,from);
        return current.feeUnits===null ? null : Number(current.feeUnits)/1e8;
      });
      await assertTsdLinkSpend(link.id,"TXC",b.feeUnits===null ? null : Number(b.feeUnits)/1e8,MAX_SEND_FEE.txc,undefined,capacity);
      const { omniSimpleSend } = await import("@/lib/omni.server");
      const sent = await withPocketKey(link, "TXC", from, (priv) =>
        omniSimpleSend({ privateKeyHex: bytesToHex(priv), fromAddress: from, toAddress: to, amount: coins, propertyId: omniLegAsset("tsd").propertyId, beforeBroadcast: record }));
      return sent.txid;
    }
    case "utxo": {
      const chain = c.utxoChain!;
      const { loadUtxosFor, feeRateFor, broadcastFor, p2pkhVersionOf, assertNodeAccepts } = await import("@/lib/utxo/io.server");
      const { buildAndSignTransfer } = await import("@/lib/txc/tx.server");
      const [utxos, feeRate] = await Promise.all([loadUtxosFor(chain, from, { atLeast: coins }), feeRateFor(chain)]);
      const tx = await withPocketKey(link, c.pocket, from, async (priv) => buildAndSignTransfer({
        privateKeyHex: bytesToHex(priv), fromAddress: from, toAddress: to, toScript: chain === "ltc" ? ltcScript(to) : undefined,
        amount: coins, utxos, feeRate, p2pkhVersion: p2pkhVersionOf(chain), symbol: c.symbol,
      }));
      await assertNodeAccepts(chain, tx.hex); // audit DN2: before anything is recorded
      if (assetId) {
        await reserveFee("fee_utxo",assetId,tx.feeSats/1e8,async()=>{
          const current = await readBalance(c,from);
          return current.units===null ? null : Number(current.units)/1e8;
        });
        const { assertTsdLinkSpend } = await import("@/lib/xchain/tsd-holds.server");
        await assertTsdLinkSpend(link.id,assetId,utxos.reduce((s,u)=>s+u.amount,0),coins+tx.feeSats/1e8,undefined,capacity);
      }
      await record(tx.txid, undefined, tx.hex);
      const id = await broadcastFor(chain, tx.hex);
      return id || tx.txid;
    }
    case "btc": {
      const { fetchBtcFeeRate, fetchBtcUtxos, broadcastBtcTx } = await import("@/lib/btc/io.server");
      const { buildAndSignBtcTransfer, feeCheckedBtcTransfer } = await import("@/lib/btc/tx.server");
      const [utxos, feeRate] = await Promise.all([fetchBtcUtxos(from), fetchBtcFeeRate()]);
      const tx = await feeCheckedBtcTransfer({ amount: coins, utxos, feeRate }, () =>
        withPocketKey(link, "BTC", from, async (priv) =>
          buildAndSignBtcTransfer({ privateKeyHex: bytesToHex(priv), fromAddress: from, toAddress: to, amount: coins, utxos, feeRate })));
      const { assertTsdLinkSpend } = await import("@/lib/xchain/tsd-holds.server");
      const b = await readBalance(c,from);
      await reserveFee("fee_btc","BTC.BTC",tx.feeSats/1e8,async()=>{
        const current = await readBalance(c,from);
        return current.units===null ? null : Number(current.units)/1e8;
      });
      await assertTsdLinkSpend(link.id,"BTC.BTC",b.units===null ? null : Number(b.units)/1e8,coins+tx.feeSats/1e8,undefined,capacity);
      await record(tx.txid, undefined, tx.hex);
      await broadcastBtcTx(tx.hex);
      return tx.txid;
    }
    case "doge":
    case "bch":
    case "dash": {
      const fam = c.kind === "doge" ? "DOGE" : c.kind === "dash" ? "DASH" : "BCH";
      const { bookUtxos, bookFeeRate, bookBroadcast } = await import("@/lib/xchain/send-io.server");
      const { buildAndSignUtxoSend } = await import("@/lib/pockets/utxo-sign.server");
      const [utxos, feeRate] = await Promise.all([bookUtxos(fam, from), bookFeeRate(fam)]);
      const tx = await withPocketKey(link, fam, from, async (priv) => buildAndSignUtxoSend({ family: fam, privateKey: priv, utxos, to, amount: units, feeRate }));
      if (assetId) await reserveFee("fee_utxo",assetId,Number(tx.fee)/1e8,async()=>{
        const current = await readBalance(c,from);
        return current.units===null ? null : Number(current.units)/1e8;
      });
      await record(tx.txid);
      await bookBroadcast(fam, tx.hex);
      return tx.txid;
    }
    case "xrp": {
      const { xrpAccount, xrpFeeDrops, xrpReserveDrops, xrpSubmit } = await import("@/lib/xchain/send-io.server");
      const { signXrpPayment } = await import("@/lib/pockets/xrp-sign.server");
      const [acct, fee] = await Promise.all([xrpAccount(from), xrpFeeDrops()]);
      const reserve = await xrpReserveDrops(acct.ownerCount);
      if (acct.balanceDrops < units + fee + reserve) throw new Error(`Not enough XRP: the XRP Ledger keeps ${Number(reserve) / 1e6} XRP locked as a reserve. Nothing was sent.`);
      if (assetId) await reserveFee("fee_xrp",assetId,Number(fee)/1e6,async()=>Number((await xrpAccount(from)).balanceDrops)/1e6);
      const tx = await withPocketKey(link, "XRP", from, async (priv) => signXrpPayment({
        privateKey: priv, to, drops: units, feeDrops: fee, sequence: acct.sequence, lastLedgerSequence: acct.currentLedger + 20,
        destinationTag: destinationTag ?? undefined,
      }));
      await record(tx.hash);
      await xrpSubmit(tx.hex);
      return tx.hash;
    }
    case "trx": {
      const { tronRefBlock, tronBroadcast, tronSun } = await import("@/lib/xchain/send-io.server");
      const { signTronTransfer } = await import("@/lib/pockets/tron-sign.server");
      const [bal, ref] = await Promise.all([tronSun(from), tronRefBlock()]);
      if (bal < units + 1_000_000n) throw new Error("Not enough TRX: keep about 1 TRX for TRON's network fee. Nothing was sent.");
      if (assetId) await reserveFee("fee_trx",assetId,1,async()=>Number(await tronSun(from))/1e6);
      const tx = await withPocketKey(link, "TRX", from, async (priv) =>
        signTronTransfer({ privateKey: priv, to, sun: units, refBlockNum: ref.number, refBlockId: ref.id, timestamp: Date.now() }));
      await record(tx.txid);
      await tronBroadcast(tx.hex);
      return tx.txid;
    }
    case "sol_spl": {
      const { prepareSolSplSend } = await import("@/lib/pockets/solana-spl.server");
      const { signSolSplTransfer } = await import("@/lib/pockets/sol-sign.server");
      const { solSend } = await import("@/lib/xchain/send-io.server");
      const { solLamports } = await import("@/lib/xchain/send-io.server");
      const prep = await prepareSolSplSend(from, to, c.symbol as "USDC" | "USDT", units);
      await reserveFee("fee_sol_spl", "SOL.SOL", Number(prep.feeLamports) / 1e9, async () => Number(await solLamports(from)) / 1e9);
      const tx = await withPocketKey(link, "SOL", from, async (priv) => signSolSplTransfer({
        privateKey: priv, from, to, symbol: c.symbol as "USDC" | "USDT", units, recentBlockhash: prep.blockhash,
      }));
      if (tx.source !== prep.source || tx.destination !== prep.destination) throw new Error("The Solana token accounts changed during preparation. Nothing was sent.");
      await record(tx.signature, undefined, tx.base64);
      const accepted = await solSend(tx.base64);
      if (accepted !== tx.signature) throw new Error("Solana returned a different transaction id. Check the network before retrying.");
      return tx.signature;
    }
    case "sol": {
      const { solBlockhash, solLamports, solSend } = await import("@/lib/xchain/send-io.server");
      const { signSolTransfer } = await import("@/lib/pockets/sol-sign.server");
      const [bal, blockhash] = await Promise.all([solLamports(from), solBlockhash()]);
      if (bal < units + 2_005_000n) throw new Error("Not enough SOL: keep about 0.002 SOL for fees and Solana's account minimum. Nothing was sent.");
      if (assetId) await reserveFee("fee_sol",assetId,0.002005,async()=>Number(await solLamports(from))/1e9);
      const tx = await withPocketKey(link, "SOL", from, async (priv) => signSolTransfer({ privateKey: priv, to, lamports: units, recentBlockhash: blockhash }));
      await record(tx.signature);
      await solSend(tx.base64);
      return tx.signature;
    }
    case "ada": {
      const { adaUtxos, adaTtl, adaParams, adaSubmit } = await import("@/lib/pockets/cardano-io.server");
      const { buildCardanoTransfer, ADA_MAX_FEE } = await import("@/lib/pockets/cardano-tx");
      if (assetId) await reserveFee("fee_ada",assetId,Number(ADA_MAX_FEE)/1e6,async()=>{
        const current = await readBalance(c,from);
        return current.units===null ? null : Number(current.units)/1e6;
      });
      const [utxos, ttl, params] = await Promise.all([adaUtxos(from), adaTtl(), adaParams()]);
      const tx = await withPocketKey(link, "ADA", from, async (priv) =>
        buildCardanoTransfer({ signingKey: priv, fromAddress: from, toAddress: to, lovelace: units, utxos, params, ttl }));
      await record(tx.txid);
      const id = await adaSubmit(tx.cborHex);
      if (id && id !== tx.txid) throw new Error("Cardano returned a different transaction id. Check the explorer before retrying.");
      return tx.txid;
    }
    case "xmr": {
      const { sendMonero } = await import("@/lib/monero/wallet.server");
      const { XMR_MAX_FEE } = await import("@/lib/monero/rules");
      if (assetId) await reserveFee("fee_xmr",assetId,XMR_MAX_FEE,async()=>{
        const current = await readBalance(c,from);
        return current.units===null ? null : Number(current.units)/1e12;
      });
      return sendMonero(link, from, to, units, record);
    }
  }
}

/** Confirmations and success of a sent withdrawal, for every coin Seeds sends. null = keep waiting. */
export async function txStatus(c: WithdrawCoin, txid: string, to?: string, units?: bigint, from?: string, evidence?: unknown) {
  if (c.kind === "xlm" || c.kind === "ton" || c.kind === "sui") {
    if (!to || units === undefined) return null;
    const { edTxStatus } = await import("@/lib/pockets/ed-send.server");
    return edTxStatus(c.pocket as "XLM" | "TON" | "SUI", txid, to, units, from, evidence);
  }
  if (c.kind === "ton_usdt") {
    if (!to || units === undefined || !from) return null;
    const { usdtTonTxStatus } = await import("@/lib/pockets/ton-usdt.server");
    return usdtTonTxStatus(txid, from, to, units, evidence);
  }
  if (c.kind === "tron_usdt") {
    if (!to || units === undefined || !from) return null;
    const { usdtTronTxStatus } = await import("@/lib/pockets/tron-usdt.server");
    return usdtTronTxStatus(txid, from, to, units, evidence);
  }
  if (c.kind === "utxo" && c.utxoChain) {
    // QA-0013: TXC/ISK/LTC sends never moved past "Sent". Unknown to the node = keep waiting, never fail.
    const { confirmationsFor } = await import("@/lib/utxo/io.server");
    const confirmations = await confirmationsFor(c.utxoChain, txid);
    return confirmations == null ? null : { confirmations, success: true as boolean | null };
  }
  if (c.kind === "omni") {
    const { fetchOmniTx } = await import("@/lib/omni.server");
    const tx = await fetchOmniTx(txid);
    if (!tx.found || tx.confirmations == null) return null;
    // Only a mined transaction the Omni layer marks invalid is a rejection; unmined stays pending.
    const success = tx.confirmations >= 1 ? tx.valid !== false : null;
    return { confirmations: tx.confirmations, success };
  }
  const rules = await import("./confirm-rules");
  if (c.kind === "btc" || c.kind === "doge" || c.kind === "bch" || c.kind === "dash") {
    const { bookTx } = await import("@/lib/xchain/send-io.server");
    return rules.readBlockbookTx(await bookTx(c.kind === "btc" ? "BTC" : c.kind === "doge" ? "DOGE" : c.kind === "dash" ? "DASH" : "BCH", txid));
  }
  if (c.kind === "xrp") { const { xrpTx } = await import("@/lib/xchain/send-io.server"); return rules.readXrpTx(await xrpTx(txid)); }
  if (c.kind === "trx") { const { tronSolidTx } = await import("@/lib/xchain/send-io.server"); return rules.readTronTx(await tronSolidTx(txid)); }
  if (c.kind === "sol") { const { solSigStatus } = await import("@/lib/xchain/send-io.server"); return rules.readSolStatus(await solSigStatus(txid)); }
  if (c.kind === "sol_spl") {
    if (!to || units === undefined || !from) return null;
    const { solSplTxStatus } = await import("@/lib/pockets/solana-spl.server");
    return solSplTxStatus(txid, from, to, c.symbol as "USDC" | "USDT", units);
  }
  if (c.kind === "ada") { const { adaTxStatus } = await import("@/lib/pockets/cardano-io.server"); return rules.readKoiosStatus(await adaTxStatus(txid)); }
  if (c.kind === "xmr") {
    if (!from) return null;
    const { moneroTransfer } = await import("@/lib/monero/wallet.server");
    return rules.readMoneroTransfer(await moneroTransfer(from, txid));
  }
  if (c.kind !== "evm") return null;
  const { fetchEvmTxStatus } = await import("@/lib/evm.server");
  return fetchEvmTxStatus(c.evmChain!, txid);
}
