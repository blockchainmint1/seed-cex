/**
 * P2P delivery to an address outside Seeds (pure, tested; no I/O).
 *
 * A partner wallet may send a buyer to /p2p with its own TSD address in the link.
 * A link can be forwarded by anyone, so the address is only ever an offer: the buy
 * screen shows it in full and the buyer must accept it, and the server re-checks
 * every rule here when the trade opens. Only TSD, only when buying from a sell ad.
 */
import type { P2pAsset } from "./p2p-config";

/** Ecosystem apps that may be named on the buy screen. Anything else shows no name. */
export const DELIVER_APPS: Record<string, string> = { cann: "CannabisCoins Wallet" };

/** The one coin that may be delivered outside the buyer's linked pocket. */
export const OUTSIDE_DELIVERY_ASSET: P2pAsset = "TSD";

/** Shape only (base58, plain address length). The server does the real checksum check. */
const ADDRESS_SHAPE = /^[1-9A-HJ-NP-Za-km-z]{26,40}$/;
const OFFER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DeliverSearch = { offer?: string; to?: string; app?: string };

/** Reads offer / to / app from the page address; anything malformed is dropped. */
export function parseDeliverSearch(search: Record<string, unknown>): DeliverSearch {
  const out: DeliverSearch = {};
  const offer = search["offer"], to = search["to"], app = search["app"];
  if (typeof offer === "string" && OFFER_ID.test(offer)) out.offer = offer.toLowerCase();
  if (typeof to === "string" && ADDRESS_SHAPE.test(to)) out.to = to;
  if (typeof app === "string" && Object.hasOwn(DELIVER_APPS, app)) out.app = app;
  return out;
}

/** The address to offer on the buy screen for this ad, or null when it doesn't apply. */
export function offeredAddress(ad: { side: "sell" | "buy"; asset: string }, to: string | undefined): string | null {
  if (!to || ad.side !== "sell" || ad.asset !== OUTSIDE_DELIVERY_ASSET) return null;
  return ADDRESS_SHAPE.test(to) ? to : null;
}

/** Display name of the sending app, or null (never the raw text from the link). */
export function appName(app: string | undefined): string | null {
  return app && Object.hasOwn(DELIVER_APPS, app) ? (DELIVER_APPS[app] ?? null) : null;
}

/**
 * Server rule at trade open. `validForCoin` is the full address check for the coin's
 * network; `sellerAddress` is the seller's own pocket address for this coin.
 * Returns the member-facing reason to refuse, or null.
 */
export function outsideDeliveryProblem(p: {
  buyAd: boolean;
  asset: string;
  to: string;
  validForCoin: boolean;
  sellerAddress: string | null;
}): string | null {
  if (p.buyAd) return "A delivery address can only be given when you are buying from a seller's ad.";
  if (p.asset !== OUTSIDE_DELIVERY_ASSET) return `Only ${OUTSIDE_DELIVERY_ASSET} can be delivered to an outside address. Other coins go to your linked wallet.`;
  if (!p.validForCoin) return `That isn't a valid ${OUTSIDE_DELIVERY_ASSET} address. Nothing was opened and nobody has been paid.`;
  if (p.sellerAddress && p.sellerAddress === p.to) return "That address belongs to the seller, so the coins would never reach you. Nothing was opened.";
  return null;
}

/** Same-site path that brings a signed-out buyer back to the same ad and address. */
export function p2pReturnPath(p: { asset?: string | undefined; offer?: string | undefined; to?: string | undefined; app?: string | undefined }): string {
  const q = new URLSearchParams();
  if (p.asset) q.set("asset", p.asset);
  if (p.offer && OFFER_ID.test(p.offer)) q.set("offer", p.offer);
  if (p.to && ADDRESS_SHAPE.test(p.to)) q.set("to", p.to);
  if (p.app && Object.hasOwn(DELIVER_APPS, p.app)) q.set("app", p.app);
  const s = q.toString();
  return s ? `/p2p?${s}` : "/p2p";
}
