/**
 * The P2P story told once (pure data, client-safe, tested).
 * /p2p/overview, the /p2p/deck slides and the generated PDFs in public/p2p-files
 * all read this file, so the page, the deck and the downloads can never disagree.
 * Every number comes from the module that enforces it; p2p-guide.test.ts ties the
 * few that live inside server validators to their source.
 */
import { P2P_LISTING_PLAN, planById } from "./billing/plans";
import { IP_LIMITS } from "./ip-rate";
import { P2P_ASSETS, P2P_ASSET_IDS, PAYMENT_METHODS } from "./p2p-config";
import { OUTSIDE_DELIVERY_ASSET } from "./p2p-deliver";
import { P2P_EMERGENCY_CODE_MAX_AGE_SEC } from "./p2p-emergency";
import { NEW_BUYER_TRADES, P2P_FEED_CACHE_SECONDS, P2P_FEED_MAX_ROWS, P2P_FILTERS } from "./p2p-public";
import { REDUCED_STEP_USD } from "./p2p-range";

export const P2P_FACTS = {
  coins: P2P_ASSET_IDS.length,
  coinList: P2P_ASSET_IDS.map((id) => ({ id, name: P2P_ASSETS[id].name })),
  methods: PAYMENT_METHODS.length,
  methodList: [...PAYMENT_METHODS],
  /** Finished trades before a buyer stops counting as new. */
  newBuyerTrades: NEW_BUYER_TRADES,
  /** Finished trades needed to vote on the community jury (listDisputes / voteDispute). */
  juryTrades: 3,
  /** saveOffer limits: minutes a buyer has to pay, and the seller's own fee. */
  payWindowMin: 10,
  payWindowMax: 240,
  sellerFeeMaxPct: 20,
  reducedStepUsd: REDUCED_STEP_USD,
  outsideDeliveryAsset: OUTSIDE_DELIVERY_ASSET,
  emergencyCodeMinutes: P2P_EMERGENCY_CODE_MAX_AGE_SEC / 60,
  feedPerMinute: IP_LIMITS.p2pFeed,
  feedCacheSeconds: P2P_FEED_CACHE_SECONDS,
  feedMaxRows: P2P_FEED_MAX_ROWS,
  feedFilters: P2P_FILTERS.length,
} as const;

const F = P2P_FACTS;

export const P2P_TAGLINE = "Buy and sell crypto with real people.";
export const P2P_PROMISE = "You pay the seller directly. The coins come straight from the seller's own wallet pocket. Seeds never holds the dollars or the coins.";

export type GuidePoint = { title: string; body: string };

export const P2P_HEADLINE_FACTS: { value: string; label: string }[] = [
  { value: String(F.coins), label: "coins you can buy or sell" },
  { value: String(F.methods), label: "common ways to pay, plus sellers' own" },
  { value: "0%", label: "Seeds fee on every P2P trade" },
  { value: "$0", label: "of your money held by Seeds" },
];

export const P2P_WHY: GuidePoint[] = [
  { title: "No middleman holding the money", body: "Most marketplaces take the seller's coins into their own account while a trade is open. On Seeds the coins stay in the seller's own trading pocket until the seller approves the release." },
  { title: "Dollars move the way people already pay", body: `Zelle, Venmo, Cash App, PayPal, bank transfer, wire or cash in person. A seller can also name a payment method of their own.` },
  { title: "Proof instead of promises", body: "Before a buyer pays, Seeds checks on the blockchain that the seller's pocket really holds the coins, sets them aside for that trade, and keeps watching." },
];

export const P2P_STEPS: GuidePoint[] = [
  { title: "Pick an offer", body: "Choose a coin, an amount and a way to pay. Every offer shows the seller's price, fee, limits and track record." },
  { title: "Seeds sets the coins aside", body: "Opening a trade reserves that exact amount against the seller's live pocket balance. A timer starts." },
  { title: "Pay the seller directly", body: `Follow the seller's payment instructions before the timer ends. Sellers choose a window from ${F.payWindowMin} to ${F.payWindowMax} minutes.` },
  { title: "Tap I've paid", body: "Add your receipt in the trade chat. Tapping I've paid does not move coins. It tells the seller to check their account." },
  { title: "Seller confirms and releases", body: "The seller sees the money and approves the send themselves, with one tap in Telegram or on the trade page. The coins go from their pocket to yours on-chain." },
];

export const P2P_PROTECTIONS: GuidePoint[] = [
  { title: "Funds verified", body: "An offer only shows when the seller's pocket can cover it and can actually send. Buyers see \"funds verified\", never the balance." },
  { title: "Lock and watch", body: "Reserved coins are re-checked while the trade is open. If the pocket drops below the reserved amount, the trade is flagged, both sides are warned and the seller's score takes the hit." },
  { title: "Seller approves every release", body: "Coins leave a seller's pocket only after that seller approves, with a Telegram tap, their Seeds PIN, or both. Seeds staff cannot release an ordinary trade on their own." },
  { title: "A timer on every trade", body: "If the buyer does not pay in time, the trade is cancelled and the seller's coins are freed for the next buyer." },
  { title: "One chat, one record", body: "Payment instructions, receipts and messages stay in the trade room. That record is what a jury and Seeds staff read if there is a dispute." },
  { title: "Block and report", body: "Any trader can block another for good or report them to Seeds from the trade room." },
];

export const P2P_BUYER_POINTS: string[] = [
  "See the price, the seller's fee and exactly how many coins you get before you open a trade.",
  "Filter by coin, payment method, amount and who is online now.",
  "Check any seller's page: finished trades, completion rate, feedback and how fast they usually release.",
  `New here? Some sellers cap a first trade until you have finished ${F.newBuyerTrades} trades. You see that limit up front.`,
  `Buying ${F.outsideDeliveryAsset}? You can have it delivered to an address of your own outside Seeds, after you confirm the address is yours.`,
];

export const P2P_SELLER_CONTROLS: GuidePoint[] = [
  { title: "Your price", body: "Follow the market with a percentage above or below it, or set a fixed price." },
  { title: "Your fee", body: `Charge your own fee from 0% to ${F.sellerFeeMaxPct}%. Buyers see it before they open a trade. Seeds takes none of it.` },
  { title: "Your limits", body: `Set a minimum and a maximum per trade, and ${F.payWindowMin} to ${F.payWindowMax} minutes for the buyer to pay.` },
  { title: "Your buyers", body: "Cap what a new buyer can spend, or require a number of finished trades before someone can trade with you." },
  { title: "Your payment details", body: "Payment instructions are private. Only the buyer in an open trade sees them. An auto-reply can greet each buyer for you." },
  { title: "Your time", body: "Switch to Away and your listings pause. Post buy ads too, and let sellers come to you." },
];

export const P2P_SELLER_PRIVACY = `Nobody sees how much you hold. If your pocket covers less than your maximum, the maximum buyers see shrinks and is rounded down to a $${F.reducedStepUsd} step, so the balance cannot be worked out. If it cannot cover your minimum, the listing hides until you top up.`;

export const P2P_SCORE = {
  intro: "Every seller carries a public trust score from 0 to 100, worked out from their own trade history on Seeds.",
  raises: ["Trades finished instead of cancelled", "Positive feedback from the other side", "Releasing quickly once the buyer has paid", "Experience: more finished trades"],
  lowers: ["A flag: reserved coins moved out during a trade", "A dispute Seeds ruled against the seller"],
  shown: ["Finished trades", "Completion rate", "Feedback, positive and negative", "Average time to release", "Average time to first reply", "Flag history"],
  ranking: "Offers are ordered by trust score, with a lift for verified funds and fast replies. Price alone does not buy the top spot.",
};

export const P2P_DISPUTE_STEPS: GuidePoint[] = [
  { title: "Open a dispute", body: "Either side can. The coins stay reserved the whole time, so nothing can be pulled away while it is reviewed." },
  { title: "The community jury looks", body: `Members with ${F.juryTrades} or more finished P2P trades read the trade chat and vote: buyer paid, or not paid.` },
  { title: "Seeds makes the final ruling", body: "Staff read every vote and the evidence. They can cancel a trade and free the coins. A release still needs the seller's own approval." },
];

export const P2P_EMERGENCY = `One narrow exception: if a recorded Seeds technical failure blocks a disputed trade's release, one admin with a fresh authenticator code (no older than ${F.emergencyCodeMinutes} minutes) can send the exact reserved amount to the buyer address saved when the trade opened. The admin is recorded and both sides are told. A payment disagreement or a slow seller never qualifies.`;

export const P2P_APP_POINTS: GuidePoint[] = [
  { title: "Open to any app", body: "No sign-up, no key. A wallet, a shop or a community site can show Seeds sellers to its own customers today." },
  { title: `${F.feedFilters} filters`, body: "Coin, payment method, amount, online now, seller score, feedback, completion rate, release speed, fee, price and first-time-buyer rules." },
  { title: "A link that opens the right ad", body: `Send a buyer straight to one seller's ad. For ${F.outsideDeliveryAsset}, the link can carry the buyer's own address, which the buyer confirms on Seeds.` },
  { title: "Fair-use limits", body: `${F.feedPerMinute} requests a minute per connection, refreshed every ${F.feedCacheSeconds} seconds, up to ${F.feedMaxRows} ads per answer.` },
];

export const P2P_APP_EXAMPLE = "A shop that wants its customers served quickly can show only sellers who usually release in under 10 minutes.";

/** The honest part: what Seeds P2P does not do. */
export const P2P_STRAIGHT_TALK: string[] = [
  "Seeds cannot reverse a bank, Zelle, Venmo or cash payment. Pay only as the seller's instructions say and keep your receipt.",
  "Some payment methods can be reversed by the sender weeks later. Sellers should release only when the money is truly in their account.",
  "A seller's speed and feedback are history, not a guarantee of the next trade.",
  "Every offer is priced and paid in US dollars.",
  "Bitcoin on P2P is real Bitcoin, sent on the Bitcoin network from the seller\u2019s own pocket. Monero is sent the same way, on the Monero network.",
  "Trades use real coins and can't be undone. Start small while you learn how a trade feels.",
  `Posting your own offers needs Seeds ${planById(P2P_LISTING_PLAN)!.name} ($${planById(P2P_LISTING_PLAN)!.monthlyUsd} a month). Buying from or selling to an existing offer is free.`,
];

export const P2P_FILES = {
  overviewPdf: "/p2p-files/seeds-p2p-overview.pdf",
  deckPdf: "/p2p-files/seeds-p2p-deck.pdf",
};
