/**
 * Launch paths: every money path the owner opens after testing it (pure; no I/O).
 *
 * Bobby, Dec 25 2026: "make me a list of every path we need to test and I'll test them one by
 * one. Each time we test a path and confirm it works, we can turn it on." The list is this file;
 * the switches live in the launch_paths table and are changed in Admin → Trading → Paths.
 *
 * defaultState is what production ran on Dec 25 2026, before the switches existed. It applies
 * where the table has no row, and on a server that has not yet managed one read of the table.
 * After a first good read, a failed read keeps the last good copy. So a deploy opens nothing that
 * wasn't already open; the one gap is a path whose default is open that the owner later switched
 * off: a freshly started server that can't read the table treats it as open until a read succeeds.
 */
export type PathState = "off" | "testers" | "open";
export const PATH_STATES: readonly PathState[] = ["off", "testers", "open"];
export const PATH_STATE_LABEL: Record<PathState, string> = { off: "Off for everyone", testers: "Admins and early access only", open: "Open to all members" };

export type PathGroup = "Swaps" | "Bridges" | "Coins and pockets" | "Order book" | "P2P" | "Account";
export const PATH_GROUPS: readonly PathGroup[] = ["Swaps", "Bridges", "Coins and pockets", "Order book", "P2P", "Account"];

export type PathDef = {
  key: string;
  group: PathGroup;
  name: string;
  /** One sentence: what a member can do when this is open. */
  what: string;
  /** Where to start the test. */
  where: string;
  /** The funded test, step by step. The path is ready when every step is true. */
  test: readonly string[];
  defaultState: PathState;
  /** False when the gate can't tell a tester from a member: the choices are Off and Open only. */
  testerStage: boolean;
  /** Anything the owner should know before opening it. */
  caution?: string;
  /** What switching this off does to work that has already started, when it is more than "that step is refused". */
  whenOff?: string;
};

/** How long a server trusts one read of the switches. */
export const PATH_SERVER_REFRESH_SECONDS = 5;
/** How often a page that is already open asks again. It also asks when the tab is looked at again. */
export const PATH_BROWSER_REFRESH_SECONDS = 60;
/**
 * What a saved change does and when, in the words the admin page shows. Three separate things:
 * the saved switch, the server's copy that decides every request, and the pages people have open.
 */
export const PATH_TIMING: readonly string[] = [
  "Saved: the switch and a history line are written to the database at once.",
  `Server: every request is decided by the server's copy of the switches, read again when it is more than ${PATH_SERVER_REFRESH_SECONDS} seconds old. The server that saved your change re-reads at once and the page tells you whether it now holds the new state. If a read fails, the server keeps deciding by its last good copy until a read works; the status line below shows when that happened.`,
  `Pages already open: a member's open page asks again every ${PATH_BROWSER_REFRESH_SECONDS} seconds and when they come back to the tab. Until then it can still show the old form. That is display only: pressing the button is decided by the server.`,
];
/** What the admin is told after a save. `serverHasIt` = the server that saved it re-read the switches and now holds the new state. */
export function savedMessage(name: string, state: PathState, serverHasIt: boolean): string {
  const saved = `Saved. ${name}: ${PATH_STATE_LABEL[state].toLowerCase()}.`;
  return serverHasIt
    ? `${saved} The server is deciding by it now. Pages members already have open follow within about ${PATH_BROWSER_REFRESH_SECONDS} seconds or on their next page load.`
    : `${saved} But the server could not confirm it is deciding by the new state yet. Reload this page and read the server check line before relying on it.`;
}
/** True for every path: the gate is asked again at each later step, not only at the start. */
export const PATH_OFF_EFFECT = "Switching a path off (or back to early access) refuses new starts, and also the next step of anything already running that needs this path. A swap or withdrawal stopped that way ends at that step: nothing more is sent, and the coins stay in the member's own pocket, possibly as the in-between coin (for example USDC or TSD). A step that was already sent to the network is not undone. Before switching a path off, check Trading → Orders & trades and Team issues for work in progress. Two-sided trades are the exception: once one side has paid, the other side's payment still goes out (BTC / TSD book, P2P USDC payout).";

const SMALL = "Use the smallest amount the form accepts.";
const ARRIVES = "The coins arrive in the pocket the quote named, and the amount is at or above the minimum the quote showed.";
const ACTIVITY = "Activity shows the swap as finished, with the right amounts and working links to both transactions.";
const REFUSED = "Sign in as an ordinary member (not early access): the form refuses with a plain message and nothing is sent.";

const defs = [
  {
    key: "thor_send", group: "Swaps", name: "Cross-network swaps (THORChain and Maya)",
    what: "Swap between coins on different networks, sent from the member's own pocket through THORChain or Maya.",
    where: "/swap — pick two coins on different networks, e.g. LTC → BTC.",
    test: [SMALL, "Get a quote, approve it, and watch the send leave your pocket.", ARRIVES, ACTIVITY, "Start a second swap and let the approval run out: nothing is sent and the swap shows as cancelled.", REFUSED],
    defaultState: "testers", testerStage: true,
    whenOff: "The second leg of a two-step swap is refused too, so a two-step swap between its legs ends holding the in-between coin in the member's pocket.",
  },
  {
    key: "tsd_direct", group: "Swaps", name: "TSD swaps in one tap",
    what: "Swap a coin to TSD, or TSD to a coin, in one approval.",
    where: "/swap — TSD on one side, e.g. TSD → BTC and BTC → TSD.",
    test: [SMALL, "Run it in both directions.", ARRIVES, ACTIVITY, "The TSD bridge fee taken matches the fee the quote showed."],
    defaultState: "open", testerStage: true,
  },
  {
    key: "tsd_compound", group: "Swaps", name: "TSD steps inside other swaps",
    what: "Lets a longer swap (pool swap, wrapped coin, HYPE, AI plan trade) run its TSD step.",
    where: "Any swap below that goes through TSD, e.g. a pool token → TSD, or an AI plan trade.",
    test: ["Open this for early access first, then run one pool swap and one wrapped-coin swap that pass through TSD.", "Each step asks for its own approval and shows the exact amounts.", ARRIVES, "Stop one swap half way (let the second approval run out): the coins from the first step are still in your pocket and Activity says where they are."],
    defaultState: "off", testerStage: true,
    whenOff: "A longer swap that has not reached its TSD step yet stops there. A buy that had sent nothing ends with nothing sent; a sell that already holds USDC ends with that USDC left in the member's pocket, and the member is told.",
    caution: "Paused since the approval repair (TP1). It has had no independent audit and no funded run since the repair.",
  },
  {
    key: "dex_swap", group: "Swaps", name: "Token swaps on pools",
    what: "Swap tokens on PulseChain, Base and other EVM pools from the member's pocket.",
    where: "/swap — pick a pool token, e.g. PLS → HEX on PulseChain.",
    test: [SMALL, "Run one swap that needs a token approval first and one that doesn't.", ARRIVES, ACTIVITY, "Set a very tight price limit so the swap fails: your coins stay in your pocket, minus network gas only.", REFUSED],
    defaultState: "testers", testerStage: true,
  },
  {
    key: "two_step", group: "Swaps", name: "Two-step swaps",
    what: "Swap two coins that have no direct route, through a middle coin, with one approval per step.",
    where: "/swap — pick a pair the form marks as two steps.",
    test: [SMALL, "Approve step one, then step two.", ARRIVES, ACTIVITY, "Run a second one and don't approve step two: the middle coin stays in your pocket and the swap says so.", REFUSED],
    defaultState: "testers", testerStage: true,
  },
  {
    key: "relay", group: "Swaps", name: "Relay swaps (including TON)",
    what: "Swap through Relay between EVM networks, Solana, TON and others.",
    where: "/swap — pick a pair the form routes through Relay.",
    test: [SMALL, "Run one swap between two EVM networks and one that touches TON.", ARRIVES, ACTIVITY, REFUSED],
    defaultState: "testers", testerStage: true,
  },
  {
    key: "hype_chain", group: "Swaps", name: "HYPE swaps",
    what: "Swap to and from HYPE on HyperEVM in a chain of steps.",
    where: "/swap — HYPE on one side.",
    test: [SMALL, "Run it into HYPE and back out.", ARRIVES, ACTIVITY, "Stop after the first step: the coins from that step are in your pocket and the swap says where.", REFUSED],
    defaultState: "testers", testerStage: true,
  },
  {
    key: "wrapped_chain", group: "Swaps", name: "TSD to a native coin through Uniswap",
    what: "Buy ETH, BNB and other native coins with TSD through the wrapped coin and Uniswap.",
    where: "/swap — TSD → ETH (or another native coin the form offers this way).",
    test: [SMALL, "Approve each step as it asks.", ARRIVES, ACTIVITY, REFUSED],
    defaultState: "testers", testerStage: true,
  },
  {
    key: "wrapped_sell", group: "Swaps", name: "Native coin back to TSD (sell-back)",
    what: "Sell ETH, BNB and other native coins back to TSD.",
    where: "/swap — ETH → TSD (or another native coin).",
    test: ["Open this for early access first.", SMALL, ARRIVES, ACTIVITY, "The TSD you receive is at or above the minimum shown."],
    defaultState: "off", testerStage: true,
    caution: "Built but never run with real coins, and not yet independently reviewed.",
  },
  {
    key: "bridge_circle", group: "Bridges", name: "USDC between networks (Circle)",
    what: "Move USDC between Ethereum, Base and other networks through Circle.",
    where: "/swap — USDC on one network → USDC on another.",
    test: [SMALL, "Approve and wait for the transfer to finish (Circle can take several minutes).", "The USDC arrives on the other network in your own pocket, for the amount shown.", ACTIVITY, REFUSED],
    defaultState: "testers", testerStage: true,
  },
  {
    key: "bridge_lifi", group: "Bridges", name: "Token bridging (LI.FI)",
    what: "Bridge tokens between EVM networks through LI.FI.",
    where: "/swap — a token on one EVM network → a token on another, where the form shows LI.FI.",
    test: [SMALL, ARRIVES, ACTIVITY],
    defaultState: "open", testerStage: true,
  },
  {
    key: "monero", group: "Coins and pockets", name: "Monero",
    what: "Deposit, hold and send Monero from a Seeds pocket.",
    where: "Account → Balances → Deposit → Monero, then Withdraw.",
    test: ["Deposit a small amount of XMR: it shows in your balance after the confirmations.", "Withdraw part of it to an outside wallet: it arrives, and the fee matches what was shown.", "Swap a little XMR to another coin if the form offers it.", REFUSED],
    defaultState: "testers", testerStage: true,
  },
  {
    key: "tron_usdt", group: "Coins and pockets", name: "USDT on TRON",
    what: "Deposit, hold and send USDT on the TRON network.",
    where: "Account → Balances → Deposit → USDT (TRON), then Withdraw.",
    test: ["Deposit a few USDT on TRON: it shows in your balance.", "Withdraw part of it to an outside TRON address: it arrives. Check the TRX needed for the network fee was explained before you sent.", REFUSED],
    defaultState: "testers", testerStage: true,
  },
  {
    key: "ed_sends", group: "Coins and pockets", name: "Stellar, TON and Sui deposits and withdrawals",
    what: "Deposit and withdraw XLM, TON and SUI.",
    where: "Account → Balances → Deposit, then Withdraw, for XLM, TON or SUI.",
    test: ["Withdraw a small amount to an outside wallet: it arrives, and Activity links to the transaction."],
    defaultState: "open", testerStage: true,
  },
  {
    key: "withdraw", group: "Coins and pockets", name: "Withdrawals from Seeds",
    what: "Send coins from a Seeds pocket to an outside address.",
    where: "Account → Balances → Withdraw.",
    test: ["Withdraw a small amount of TXC and of one EVM coin: both arrive.", "Withdraw to a new address: the wait and the approval work as the page says."],
    defaultState: "open", testerStage: true,
    whenOff: "A withdrawal that is still waiting out its hold is checked again when it is due and is not sent while this is off.",
  },
  {
    key: "btc_market", group: "Order book", name: "BTC / TSD order book (real Bitcoin)",
    what: "Trade real Bitcoin against TSD on the order book; Bitcoin moves on the Bitcoin network.",
    where: "/trade — BTC / TSD.",
    test: ["Set this to early access first. You need two early-access accounts. Only they can place orders, and only their orders are on the book: an order left by anyone else (placed while the book was open, or by a member since removed from early access) is hidden from the book and never matched until the book is open to everyone again.", "Before you start, the book on /trade should be empty or show only your test accounts' orders. That is the book your test trades against.", "Place a small sell from one account and a matching buy from the other.", "The Bitcoin arrives in the buyer's Bitcoin pocket and the TSD in the seller's TXC pocket.", "Activity shows the trade as settled on both accounts, with both transactions.", "Place an order and cancel it: nothing moves.", "Let one matched trade time out without paying: both sides keep their coins.", REFUSED],
    defaultState: "off", testerStage: true,
    caution: "Never audited and never run with real Bitcoin. Run the test in early access before opening it to every member.",
    whenOff: "No new orders and no new matches. A matched trade that has sent nothing is refused and both sides keep their coins. A trade whose first payment has already left still sends its second payment, so nobody is left paid on one side only. Orders already placed stay their owners' and can be cancelled. Going back from open to early access takes other members' orders off the book (hidden and never matched) without cancelling them; they return if the book opens again.",
  },
  {
    key: "p2p_btc", group: "P2P", name: "Bitcoin on P2P",
    what: "Buy and sell real Bitcoin for cash on the P2P desk.",
    where: "/p2p — a BTC listing.",
    test: ["With two accounts, post a small BTC sell listing and take it.", "Mark it paid, then release: the Bitcoin arrives at the buyer's address.", "Open a second trade and cancel it before paying: the seller's Bitcoin is free again.", REFUSED],
    defaultState: "testers", testerStage: true,
  },
  {
    key: "p2p_mirror", group: "P2P", name: "P2P listings that also pay out in USDC",
    what: "A TSD sell listing can also be bought as USDC: Seeds converts the seller's TSD at release.",
    where: "/p2p — post a TSD sell listing with “Also offer this listing as USDC” on, then take it as USDC from a second account.",
    test: ["Set this to early access first. You need two early-access accounts: the USDC version is shown only to early-access buyers, and only on early-access sellers' listings.", "The buyer receives exactly the USDC amount shown.", "The seller's TSD pot goes down by the trade plus no more than the 3% cushion; the unused cushion comes back.", "Cancel a second trade before paying: the seller's whole pot is free again.", "Open a third trade, mark it paid, switch this path off, then release: the buyer still receives the USDC.", REFUSED],
    defaultState: "off", testerStage: true,
    caution: "Never audited and never run with real coins. Run the test in early access before opening it to every member.",
    whenOff: "No new USDC-payout trades, and the USDC version of listings is hidden. Trades already open finish as normal: the buyer can pay, the seller can release, the team can rule on a dispute, and the conversion runs. To stop the conversions themselves, pause TSD Bridge: a buyer who has paid then waits for it to resume, or opens a dispute for the team to rule on.",
  },
  {
    key: "pin", group: "Account", name: "Seeds PIN approvals",
    what: "Approve trades, swaps and withdrawals with a 6-digit PIN instead of, or as well as, the Telegram tap.",
    where: "Account → Security → Seeds PIN.",
    test: ["Link your wallet again and set a PIN within 15 minutes.", "Choose “PIN”, then approve a small swap with it.", "Type a wrong PIN five times: the PIN locks for the time the page says, and Telegram still works.", "Use “forgot my PIN”: the reset waits 24 hours as the page says."],
    defaultState: "testers", testerStage: true,
  },
  {
    key: "token_launch", group: "Account", name: "Token launches",
    what: "Create a new token from Seeds and pay the launch cost from the member's own pocket.",
    where: "/tokens (Token studio).",
    test: ["Launch a throwaway token on the cheapest network offered.", "The token contract appears on the network's explorer with the name, symbol and supply you entered.", "The cost taken matches the cost shown before you approved.", REFUSED],
    defaultState: "testers", testerStage: true,
  },
  {
    key: "plan_starter", group: "Account", name: "Starter plan checkout",
    what: "Members can buy the Starter plan.",
    where: "/plans.",
    test: ["Buy one month with a small real payment: the plan shows as active with the right end date.", "Check that Starter gives the member something they can see. Today it switches on no benefit."],
    defaultState: "testers", testerStage: true,
    caution: "Starter has no working benefit yet. Opening it would charge members for nothing.",
  },
] as const satisfies readonly PathDef[];

export type PathKey = (typeof defs)[number]["key"];
export const PATHS: readonly (PathDef & { key: PathKey })[] = defs;
export const PATH_BY_KEY = Object.fromEntries(PATHS.map((p) => [p.key, p])) as Record<PathKey, PathDef & { key: PathKey }>;
export const isPathKey = (k: string): k is PathKey => Object.hasOwn(PATH_BY_KEY, k);

/** Switches that already live somewhere else, or are locked in code. Shown on the same page so the list is complete. */
export const OTHER_SWITCHES: readonly { name: string; where: string; note: string }[] = [
  { name: "Seeds AI real buying", where: "/admin/ai", note: "Two switches (early access, other members) and one stop for everyone. Test: lock a small plan with real buying on, approve the day's trades, and check each trade in Activity." },
  { name: "Seeds Lend", where: "", note: "Locked in code, not a switch. It stays closed until the price-age finding (SEEDS-003) is fixed and re-reviewed." },
  { name: "Welcome gift", where: "", note: "Locked in code until the gift wallet review is done." },
  { name: "TEXITcoin wrapped Bitcoin, Ether and Litecoin books", where: "", note: "Retired for good. Not a switch." },
];

/** Why a save can't go through, or null. */
export function pathChangeProblem(p: { key: string; state: string; notes: string }): string | null {
  if (!isPathKey(p.key)) return "That path isn't on the list.";
  if (!(PATH_STATES as readonly string[]).includes(p.state)) return "Pick Off, early access, or open.";
  if (p.state === "testers" && !PATH_BY_KEY[p.key].testerStage) return "This path has no early-access stage. Choose Off or Open.";
  if (p.notes.length > 4000) return "Keep the notes under 4,000 characters.";
  return null;
}
