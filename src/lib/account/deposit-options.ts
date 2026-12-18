/**
 * Every coin and network a member can deposit into (or withdraw from) their
 * HME trading pocket — client-safe, pure, tested.
 *
 * One receive address per pocket key family: TSD rides on the TEXITcoin
 * address, every EVM network shares the EVM address. A network is open for
 * deposits only when the coins can get back out again — HME Wallet can send
 * them, Seeds can swap them back to TSD, or (PulseChain only) Seeds sends them
 * out for the member after a hold. Anything else would be a one-way trip, so it
 * stays closed.
 */
import { POCKET_SPECS, type PocketCoin } from "@/lib/pockets/coins";
import { edSendBlocker, edSendStage } from "@/lib/pockets/ed-send-rules";
import { tronUsdtBlocker, tronUsdtStage } from "@/lib/pockets/tron-usdt";
import { moneroBlocker, moneroStage } from "@/lib/monero/rules";
import { ECOSYSTEM_TOKENS } from "@/lib/dex/ecosystem-tokens";
import { PYUSD_CONTRACT } from "@/lib/chains";
import { SOL_USDC_MINT, SOL_USDT_MINT } from "@/lib/pockets/solana-spl";

export type EvmChain = "ethereum" | "base" | "bsc" | "zcu" | "pulsechain" | "hyperevm" | "avalanche";

export type DepositNetwork = {
  /** Unique across the catalog, used in URLs. */
  id: string;
  label: string;
  pocket: PocketCoin;
  evmChain?: EvmChain;
  /** Shown on the deposit screen, most important first. */
  notes: string[];
  /**
   * HME Wallet holds the key but can't send on this network (PulseChain), so
   * Seeds signs withdrawals for the member — to an address they pick, after a hold.
   */
  seedsSends?: boolean;
  /** A token shares a native pocket but has its own activation and balance reading. */
  token?: "USDT_TRON" | "USDC_SOL" | "USDT_SOL";
};

export type MarketPath = "/trade/tsd-txc" | "/trade/btc-tsd" | "/trade/eth-tsd" | "/trade/tsd-usdc" | "/trade/ltc-tsd" | "/trade/isk-tsd" | "/trade/zcu-tsd" | "/trade/pls-tsd" | "/trade/hex-tsd" | "/trade/phex-tsd" | "/trade/hype-tsd" | "/trade/avax-tsd";
export type DepositAsset = { symbol: string; name: string; networks: DepositNetwork[]; market?: MarketPath };

/** QA-0135: a member sent ETH on Ethereum while looking at the Base page; the address is the same, the sending side picks the network. */
const evmNote = (label: string) => `This address is the same on Ethereum, Base and the other networks like them. Where your coins land is decided by the network you choose in the wallet or exchange you send from: choose ${label} there. If you choose another network, the coins arrive on that network instead and won't show here.`;
const evm = (chain: EvmChain, label: string, gas: string, extra: string[] = []): DepositNetwork => ({
  id: chain, label, pocket: "EVM", evmChain: chain,
  notes: [...extra, evmNote(label), `Keep a little ${gas} at this address to pay network fees when the coins move.`],
});

const PULSE_NOTES = (coin: string) => [
  "HME Wallet can't send on PulseChain yet. Seeds sends it out for you instead: to an address you choose, after a hold of at least 24 hours that you can cancel.",
  `Send ${coin} on PulseChain only — not on Ethereum. The same 0x address exists on both, but they are different coins.`,
  "Keep a little PLS at this address to pay PulseChain network fees.",
];
const pulse = (coin: string): DepositNetwork => ({ id: "pulsechain", label: "PulseChain", pocket: "EVM", evmChain: "pulsechain", notes: PULSE_NOTES(coin), seedsSends: true });

const HYPE_NOTES = [
  "HME Wallet can't send on HyperEVM yet. Seeds sends it out for you instead: to an address you choose, after a hold you can cancel.",
  "Send HYPE on HyperEVM (network 999) only. Not from HyperCore, Solana or any other network — Solana \"HYPE\" tokens are copycats.",
  "Moving HYPE off Hyperliquid's exchange (HyperCore)? Transfer it to HyperEVM there first, then send it here.",
  "Keep a little HYPE at this address to pay HyperEVM network fees (each send costs well under a cent).",
];
const hyperevm: DepositNetwork = { id: "hyperevm", label: "HyperEVM", pocket: "EVM", evmChain: "hyperevm", notes: HYPE_NOTES, seedsSends: true };

const avalanche: DepositNetwork = { id: "avalanche", label: "Avalanche C-Chain", pocket: "EVM", evmChain: "avalanche", seedsSends: true, notes: [
  "HME Wallet can't send on Avalanche yet. Seeds sends it out for you instead: to an address you choose, after a hold you can cancel.",
  "Send AVAX on the C-Chain only (addresses start 0x). Not from the X-Chain or P-Chain — those coins won't arrive.",
  "Keep a little AVAX at this address to pay Avalanche network fees.",
] };

const monero: DepositNetwork = { id: "xmr", label: "Monero", pocket: "XMR", seedsSends: true, notes: [
  "HME Wallet can't send Monero yet. Seeds sends it out for you: to an address you choose, after a hold you can cancel.",
  "Send XMR on the Monero network only. Your balance shows a few minutes after the payment, and coins can move again after about 20 minutes (10 blocks).",
  "This is Trezor's Monero wallet for your recovery phrase — Ledger makes a different wallet from the same words.",
] };

const cardano: DepositNetwork = { id: "ada", label: "Cardano", pocket: "ADA", seedsSends: true, notes: [
  "HME Wallet can't send Cardano yet. Seeds sends it out for you: to an address you choose, after a hold you can cancel.",
  "Send ADA on the Cardano network only (addresses start addr1). Other Cardano tokens sent here stay put — Seeds only moves ADA.",
  "This is the standard Cardano wallet for your recovery phrase (the method Yoroi, Eternl and Lace use).",
] };

const HME_CANT = "HME Wallet can't hold this coin. To take it out, withdraw it through Seeds or swap it back to TSD.";
const SOL_TOKEN_CANT = "HME Wallet can't show these Solana tokens. To take them out, withdraw them through Seeds.";
const EXTRA_NOTES: Record<"DOGE" | "BCH" | "XRP" | "TRX" | "SOL" | "ZEC" | "DASH", string[]> = {
  DOGE: [HME_CANT, "Send DOGE on the Dogecoin network only."],
  BCH: [HME_CANT, "Send Bitcoin Cash only — not Bitcoin or Bitcoin SV."],
  DASH: [HME_CANT, "Send DASH on the Dash network only (addresses start X). Swaps for DASH run through Maya."],
  XRP: [HME_CANT, "No destination tag needed: this address is yours alone.", "The XRP Ledger only activates a new address once it receives its minimum reserve, and that reserve can't be moved out."],
  TRX: [HME_CANT, "Send TRX on the TRON network only."],
  SOL: [HME_CANT, "Send SOL on the Solana network only. A tiny amount always stays behind to keep the address open."],
  ZEC: ["Transparent t1 addresses only — shielded Zcash is not supported."],
};

export const DEPOSIT_ASSETS: DepositAsset[] = [
  { symbol: "TSD", name: "Texas Stable Dollar", market: "/trade/tsd-txc", networks: [{
    id: "txc-omni", label: "TEXITcoin · Omni #39", pocket: "TXC",
    notes: ["Send TSD (Omni property #39) only. It arrives at your TEXITcoin address.", "Also keep a little TXC at this address — moving TSD costs a small TXC fee."],
  }] },
  { symbol: "TXC", name: "TEXITcoin", market: "/trade/tsd-txc", networks: [{ id: "txc", label: "TEXITcoin", pocket: "TXC", notes: ["Send TXC on the TEXITcoin network only."] }] },
  { symbol: "BTC", name: "Bitcoin", market: "/trade/btc-tsd", networks: [{ id: "btc", label: "Bitcoin", pocket: "BTC", notes: ["Send native Bitcoin only — not Lightning, not wrapped BTC on another network."] }] },
  { symbol: "ETH", name: "Ether", market: "/trade/eth-tsd", networks: [evm("ethereum", "Ethereum", "ETH"), evm("base", "Base", "ETH")] },
  { symbol: "USDC", name: "USD Coin", market: "/trade/tsd-usdc", networks: [evm("ethereum", "Ethereum", "ETH"), evm("base", "Base", "ETH"), evm("bsc", "BNB Chain", "BNB"),
    { id: "sol", label: "Solana", pocket: "SOL", seedsSends: true, token: "USDC_SOL", notes: [SOL_TOKEN_CANT, `Circle's native USDC on Solana only. Official token mint: ${SOL_USDC_MINT}.`, "USDC uses the same Solana pocket address as SOL. Keep up to 0.003 SOL there for the network and, when needed, the recipient's token account. Other Solana tokens aren't shown or moved."] }] },
  { symbol: "USDT", name: "Tether", networks: [evm("ethereum", "Ethereum", "ETH"), evm("base", "Base", "ETH"), evm("bsc", "BNB Chain", "BNB"),
    { id: "sol", label: "Solana", pocket: "SOL", seedsSends: true, token: "USDT_SOL", notes: [SOL_TOKEN_CANT, `Tether's native USDT on Solana only. Official token mint: ${SOL_USDT_MINT}.`, "USDT uses the same Solana pocket address as SOL. Keep up to 0.003 SOL there for the network and, when needed, the recipient's token account. Other Solana tokens aren't shown or moved."] },
    { id: "trx", label: "TRON", pocket: "TRX", seedsSends: true, token: "USDT_TRON", notes: ["Tether's USDT on TRON (TRC-20) only. Other TRON tokens aren't shown or moved.", "USDT uses the same TRON pocket address as TRX. Keep TRX there for energy, bandwidth and network fees; Seeds checks this send's cost before anything leaves."] },
    { id: "ton", label: "TON", pocket: "TON", seedsSends: true, notes: ["Tether's USD₮ on TON only (other TON tokens sent here aren't shown or moved).", "Sending it out costs a little TON, so keep about 0.1 TON in your TON pocket too."] }] },
  { symbol: "PYUSD", name: "PayPal USD", networks: [evm("ethereum", "Ethereum", "ETH", [
    `Send PayPal USD (PYUSD) on Ethereum only. Official token contract: ${PYUSD_CONTRACT}.`,
    `To see or send it in HME Wallet, add PYUSD as a custom token: ${PYUSD_CONTRACT}.`,
  ])] },
  { symbol: "LTC", name: "Litecoin", market: "/trade/ltc-tsd", networks: [{ id: "ltc", label: "Litecoin", pocket: "LTC", notes: ["Send LTC on the Litecoin network only."] }] },
  { symbol: "ISK", name: "Iskandercoin", market: "/trade/isk-tsd", networks: [{ id: "isk", label: "Iskandercoin", pocket: "ISK", notes: ["Send ISK on the Iskandercoin network only."] }] },
  { symbol: "BNB", name: "BNB", networks: [evm("bsc", "BNB Chain", "BNB")] },
  { symbol: "ZCU", name: "ZeroChill", market: "/trade/zcu-tsd", networks: [evm("zcu", "ZeroChill", "ZCU")] },
  { symbol: "PLS", name: "PulseChain", market: "/trade/pls-tsd", networks: [pulse("PLS")] },
  { symbol: "HEX", name: "HEX on Ethereum", market: "/trade/hex-tsd", networks: [evm("ethereum", "Ethereum", "ETH", [
    "This is HEX on Ethereum. HEX on PulseChain is a different coin — deposit it as pHEX.",
    "To see or send it in HME Wallet, add HEX as a custom token: 0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39.",
  ])] },
  { symbol: "pHEX", name: "HEX on PulseChain", market: "/trade/phex-tsd", networks: [pulse("pHEX")] },
  ...ECOSYSTEM_TOKENS.map((t): DepositAsset => ({ symbol: t.symbol, name: t.name, networks: [{ ...evm("ethereum", "Ethereum", "ETH", [`Send ${t.symbol} on Ethereum only. Token contract: ${t.address}.`]), seedsSends: true }] })),
  { symbol: "HYPE", name: "Hyperliquid", market: "/trade/hype-tsd", networks: [hyperevm] },
  { symbol: "XMR", name: "Monero", networks: [monero] },
  { symbol: "ADA", name: "Cardano", networks: [cardano] },
  { symbol: "AVAX", name: "Avalanche", market: "/trade/avax-tsd", networks: [avalanche] },
  { symbol: "XLM", name: "Stellar", networks: [{ id: "xlm", label: "Stellar", pocket: "XLM", seedsSends: true, notes: ["Native XLM on Stellar only. No memo is needed for your own pocket.", "Stellar keeps an account reserve; only the balance above its reserve and network fee can leave."] }] },
  { symbol: "TON", name: "Toncoin", networks: [{ id: "ton", label: "TON", pocket: "TON", seedsSends: true, notes: ["Native TON on mainnet only, not jettons or wrapped TON.", "Your pocket is a W5 (v5R1) wallet. Keep a little TON for fees and storage; no comment is needed for your own pocket."] }] },
  { symbol: "SUI", name: "Sui", networks: [{ id: "sui", label: "Sui", pocket: "SUI", seedsSends: true, notes: ["Native SUI on Sui mainnet only, not wrapped SUI or other Sui tokens.", "Keep a little SUI for gas when coins move."] }] },
  ...(["DOGE", "BCH", "XRP", "TRX", "SOL", "ZEC", "DASH"] as const).map((c): DepositAsset => ({
    symbol: c, name: POCKET_SPECS[c].name.replace(" (transparent)", ""),
    networks: [{ id: c.toLowerCase(), label: POCKET_SPECS[c].name, pocket: c, notes: EXTRA_NOTES[c] }],
  })),
];


export function findAsset(symbol: string | undefined): DepositAsset | undefined {
  if (!symbol) return undefined;
  const want = symbol.toUpperCase();
  return DEPOSIT_ASSETS.find((a) => a.symbol.toUpperCase() === want);
}

export function findNetwork(asset: DepositAsset | undefined, id: string | undefined): DepositNetwork | undefined {
  if (!asset) return undefined;
  return asset.networks.find((n) => n.id === id) ?? (asset.networks.length === 1 ? asset.networks[0] : undefined);
}

/** The pocket key family's address map key in the HME link (EVM = "EVM"). */
export function addressFor(net: DepositNetwork, addresses: Record<string, string | undefined>): string | null {
  return addresses[net.pocket] ?? null;
}

/** Tokens never inherit the native coin's balance merely because they share its address. */
export function pocketBalanceKey(asset: DepositAsset, net: DepositNetwork): string {
  if (asset.symbol === "USDT" && net.id === "ton") return "USDT_TON";
  if (net.token) return net.token;
  return net.pocket;
}

/** How a coin on this network leaves the pocket. */
export type WithdrawRoute = "hme" | "swap" | "seeds" | "none";
export function withdrawRoute(net: DepositNetwork): WithdrawRoute {
  if (net.seedsSends) return "seeds";
  const spec = POCKET_SPECS[net.pocket];
  if (spec.hmeToday) return "hme";
  return spec.signing === "ready" ? "swap" : "none";
}

export type DepositState = { ok: true; address: string } | { ok: false; reason: string };

/**
 * Can the member deposit this coin on this network right now, and where to.
 * `seedsSendBlocker`: for networks Seeds sends out (PulseChain), why Seeds can't
 * send for this member right now (null = it can). Unknown counts as closed.
 */
export function depositState(
  net: DepositNetwork, linked: boolean, addresses: Record<string, string | undefined>, seedsSendBlocker?: string | null,
): DepositState {
  // Review stays locked. At testers/open, the member's server-verified send blocker
  // below decides: an eligible tester can receive without opening a one-way deposit.
  if (net.token === "USDT_TRON" && tronUsdtStage() === "review") return { ok: false, reason: tronUsdtBlocker() ?? "USDT on TRON isn't ready for deposits." };
  if (net.pocket === "XMR" && moneroStage() === "review") return { ok: false, reason: moneroBlocker() ?? "Monero isn't ready for deposits." };
  const newChain = edSendBlocker(net.pocket);
  if (newChain && edSendStage() === "review") return { ok: false, reason: newChain };
  if (!linked) return { ok: false, reason: "Link your HME Wallet trading pocket first — deposits go to that pocket." };
  if (withdrawRoute(net) === "seeds" && seedsSendBlocker !== null)
    return { ok: false, reason: `Deposits on ${net.label} stay off for you until Seeds can send them back out: ${seedsSendBlocker ?? "checking…"}` };
  if (withdrawRoute(net) === "none")
    return { ok: false, reason: `Seeds can't send ${POCKET_SPECS[net.pocket].name} out yet, so deposits stay off — anything sent now would be stuck.` };
  const address = addressFor(net, addresses);
  if (!address)
    return { ok: false, reason: `Your linked pocket doesn't include ${POCKET_SPECS[net.pocket].name} yet. Use "Add new coins" on Account → Security once HME Wallet can share it.` };
  return { ok: true, address };
}

/** Readiness belongs to a specific network, never whichever sibling is selected. */
export function depositStates(
  asset: DepositAsset | undefined, linked: boolean, addresses: Record<string, string | undefined>,
  blockers: Partial<Record<string, string | null>>,
): Record<string, DepositState> {
  return Object.fromEntries((asset?.networks ?? []).map((net) => [net.id, depositState(net, linked, addresses, blockers[net.id])]));
}
