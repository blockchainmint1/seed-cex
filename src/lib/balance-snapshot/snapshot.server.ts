import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { holdingsTotal, priceFor, shouldPublishAfterScan, type Holding } from "./rules";

const PER_RUN = 25;
const EVM_CHAINS = ["base", "ethereum", "bsc", "zcu", "pulsechain", "hyperevm", "avalanche"] as const;

type DueLink = { link_id: string; user_id: string };

/**
 * Daily read-only balance snapshot of each active wallet link, at the hour of day it was linked.
 * Reads public chain data only (never a key), at most PER_RUN links per run, one run at a time.
 */
export async function takeDueBalanceSnapshots(): Promise<{ taken: number; skipped?: string }> {
  if (!(await takeLease())) return { taken: 0, skipped: "another run is going" };
  try {
    const { data: due } = await supabaseAdmin.rpc("links_due_balance_snapshot", { p_limit: PER_RUN });
    const taken = await snapshotLinks((due ?? []) as DueLink[], false);
    return { taken };
  } finally {
    // Once a day after 00:30 UTC: publish the rounded homepage total and clear 90-day-old coin lists.
    const { error: pubErr } = await supabaseAdmin.rpc("publish_platform_balance_total", { p_force: false });
    if (pubErr) console.error("[balance-snapshot] publish failed", pubErr.message);
    await releaseLease();
  }
}

export type ScanResult = { taken: number; remaining: number; published: boolean; skipped?: string };

/**
 * Admin-forced scan: every linked wallet with no reading yet today, a batch at a time, so the
 * homepage figure can be published now instead of waiting for the daily window. Public chain data
 * only (never a key), one run at a time, and the figure is republished only once nothing is left.
 */
export async function scanBalanceSnapshotsNow(input?: { batch?: number }): Promise<ScanResult> {
  const batch = Math.max(1, Math.min(input?.batch ?? PER_RUN, 100));
  if (!(await takeLease())) return { taken: 0, remaining: 0, published: false, skipped: "another run is going" };
  try {
    const { data: due } = await supabaseAdmin.rpc("links_for_balance_snapshot", { p_limit: batch });
    const taken = await snapshotLinks((due ?? []) as DueLink[], true);
    const { data: left } = await supabaseAdmin.rpc("links_for_balance_snapshot", { p_limit: 100 });
    const remaining = (left ?? []).length;
    let published = false;
    if (shouldPublishAfterScan({ taken, remaining })) {
      const { data, error } = await supabaseAdmin.rpc("publish_platform_balance_total", { p_force: true });
      if (error) console.error("[balance-snapshot] forced publish failed", error.message);
      else published = data === true;
      if (published) await dropHomeCache();
    }
    return { taken, remaining, published };
  } finally {
    await releaseLease();
  }
}

/** What the team sees before pressing scan: coverage today and the figure the homepage shows. */
export async function fetchBalanceScanStatus(): Promise<{
  activeLinks: number;
  readToday: number;
  waiting: number;
  lastTakenAt: string | null;
  published: { usd: number; wallets: number; at: string } | null;
}> {
  const today = new Date().toISOString().slice(0, 10);
  const [active, read, last, pub, waiting] = await Promise.all([
    supabaseAdmin.from("hme_links").select("id", { count: "exact", head: true }).eq("status", "active"),
    supabaseAdmin.from("member_balance_snapshots").select("id", { count: "exact", head: true }).eq("snap_date", today),
    supabaseAdmin.from("member_balance_snapshots").select("taken_at").order("taken_at", { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.from("platform_balance_published").select("usd_total, wallets, published_at").order("snap_date", { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.rpc("links_for_balance_snapshot", { p_limit: 100 }),
  ]);
  return {
    activeLinks: active.count ?? 0,
    readToday: read.count ?? 0,
    waiting: (waiting.data ?? []).length,
    lastTakenAt: last.data?.taken_at ?? null,
    published: pub.data ? { usd: Number(pub.data.usd_total), wallets: pub.data.wallets, at: pub.data.published_at } : null,
  };
}

async function takeLease(): Promise<boolean> {
  const { data: got } = await supabaseAdmin.rpc("take_balance_snapshot_lease", { p_seconds: 600 });
  return got === true;
}

async function releaseLease(): Promise<void> {
  await supabaseAdmin.rpc("release_balance_snapshot_lease");
}

/** The homepage reads this figure through the shared cache; drop the copy so the new one shows. */
async function dropHomeCache(): Promise<void> {
  try {
    await supabaseAdmin.from("shared_cache").delete().eq("key", "home:platform-balance-total");
  } catch {
    /* the next reader refreshes it */
  }
}

async function snapshotLinks(links: DueLink[], forced: boolean): Promise<number> {
  if (!links.length) return 0;
  const prices = await loadPrices();
  let taken = 0;
  for (const link of links) {
    try {
      const { data: addrs } = await supabaseAdmin.from("pocket_addresses").select("coin, address").eq("link_id", link.link_id);
      const a: Record<string, string> = Object.fromEntries((addrs ?? []).map((r) => [r.coin, r.address]));
      const { rows, complete } = await readHoldings(a);
      const holdings: Holding[] = rows.map((r) => {
        const p = priceFor(r.coin, prices.quotes, prices.own);
        return { ...r, usd: p == null ? null : Math.round(r.amount * p * 100) / 100 };
      });
      const { error } = await supabaseAdmin.from("member_balance_snapshots").upsert({
        link_id: link.link_id, user_id: link.user_id,
        snap_date: new Date().toISOString().slice(0, 10),
        taken_at: new Date().toISOString(),
        holdings, usd_total: holdingsTotal(holdings), complete,
      }, { onConflict: "link_id,snap_date", ignoreDuplicates: !forced });
      if (!error) taken++;
      else console.error("[balance-snapshot] save failed", error.message);
    } catch (e) {
      console.error("[balance-snapshot] link failed", (e as Error).message);
    }
  }
  return taken;
}

async function loadPrices(): Promise<{ quotes: Record<string, number>; own: Record<string, number> }> {
  const { fetchQuotes, TRACKED } = await import("@/lib/cmc.server");
  const quotes: Record<string, number> = {};
  const own: Record<string, number> = {};
  try { for (const q of (await fetchQuotes(TRACKED)).quotes) quotes[q.symbol] = q.price; } catch { /* unpriced */ }
  try {
    const { fetchOrderBook, fetchTape } = await import("@/lib/market.server");
    const { HOME_COIN_MARKETS, bookRow } = await import("@/lib/markets/primary-rows");
    const now = Date.now();
    for (const h of HOME_COIN_MARKETS) {
      const [book, tape] = await Promise.all([fetchOrderBook(h.pairId), fetchTape(h.pairId, 500)]);
      const row = bookRow(h, tape, book, now);
      if (row.price != null) own[row.base] = row.price;
    }
  } catch { /* unpriced */ }
  return { quotes, own };
}

type Raw = { coin: string; network: string; amount: number };

async function readHoldings(a: Record<string, string>): Promise<{ rows: Raw[]; complete: boolean }> {
  const rows: Raw[] = [];
  let complete = true;
  const add = (coin: string, network: string, amount: number | null | undefined, online: boolean) => {
    if (!online || amount == null) { complete = false; return; }
    if (amount > 0) rows.push({ coin, network, amount });
  };
  const jobs: Promise<void>[] = [];
  if (a["TXC"]) {
    const addr = a["TXC"];
    jobs.push((async () => {
      const { fetchAddressStats } = await import("@/lib/txc.server");
      const s = await fetchAddressStats(addr);
      add("TXC", "txc", s.confirmed, s.online);
    })());
    jobs.push((async () => {
      const { fetchOmniBalance } = await import("@/lib/omni.server");
      const b = await fetchOmniBalance(addr);
      add("TSD", "txc-omni", b.balance, b.online);
    })());
  }
  for (const [coin, chain] of [["LTC", "ltc"], ["ISK", "isk"]] as const) {
    const addr = a[coin];
    if (!addr) continue;
    jobs.push((async () => {
      const { loadDisplayUtxosFor, utxoChainOnline } = await import("@/lib/utxo/io.server");
      if (!utxoChainOnline(chain)) return add(coin, chain, null, false);
      const u = await loadDisplayUtxosFor(chain, addr);
      add(coin, chain, u.reduce((s, x) => s + x.amount, 0), true);
    })());
  }
  if (a["BTC"]) {
    const addr = a["BTC"];
    jobs.push((async () => {
      const { fetchBtcBalance } = await import("@/lib/btc/io.server");
      const b = await fetchBtcBalance(addr);
      add("BTC", "btc", b.confirmed, b.online);
    })());
  }
  if (a["EVM"]) {
    const addr = a["EVM"];
    jobs.push((async () => {
      const { fetchEvmBalances } = await import("@/lib/evm.server");
      for (const c of EVM_CHAINS) {
        const list = await fetchEvmBalances(c, addr).catch(() => null);
        if (!list) { complete = false; continue; }
        for (const r of list) add(r.symbol, c, r.balance, r.online);
      }
    })());
  }
  const { POCKET_SPECS } = await import("@/lib/pockets/coins");
  const { fetchExtraBalance } = await import("@/lib/pockets/io.server");
  for (const [coin, addr] of Object.entries(a)) {
    if (["TXC", "ISK", "LTC", "BTC", "EVM"].includes(coin)) continue;
    if (!POCKET_SPECS[coin as keyof typeof POCKET_SPECS]?.balanceReadable) continue;
    jobs.push((async () => {
      const b = await fetchExtraBalance(coin as never, addr);
      add(coin, coin.toLowerCase(), b, b != null);
    })());
  }
  const settled = await Promise.allSettled(jobs);
  if (settled.some((s) => s.status === "rejected")) complete = false;
  return { rows, complete };
}
