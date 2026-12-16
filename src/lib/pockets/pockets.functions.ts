import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Balances for the extra pocket coins (DOGE, BCH, ZEC, XRP, TRX, SOL, DASH, ATOM, RUNE, ADA) of the
 * caller's own active HME link. Addresses are derived server-side from the
 * stored public keys, so this can't be used to look up arbitrary addresses.
 */
export const getMyExtraPocketBalances = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ({ fresh: Boolean((input as { fresh?: unknown } | undefined)?.fresh === true) }))
  .handler(async ({ context, data: input }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.from("hme_links").select("account, paths, xpubs")
      .eq("user_id", context.userId).eq("status", "active").maybeSingle();
    if (!data) return [];
    const { extraPocketAddresses } = await import("./extra-addresses.server");
    const { fetchExtraReading } = await import("./io.server");
    const { POCKET_SPECS } = await import("./coins");
    // Monero balances need a private view-key scan, which Seeds doesn't run, so it isn't listed.
    const rows: { coin: string; address: string; balance: number | null; arriving: number }[] = Object.entries(extraPocketAddresses(data))
      .filter(([coin]) => POCKET_SPECS[coin as keyof typeof POCKET_SPECS]?.balanceReadable)
      .map(([coin, address]) => ({ coin, address: address!, balance: null, arriving: 0 }));
    const { shared } = await import("@/lib/cache/shared-cache.server");
    const { CACHE_TIMES, balanceKey } = await import("@/lib/cache/shared-cache-rules");
    // Display only; sends read the chain live. `arriving` feeds only the "arriving" note.
    await Promise.all(rows.map(async (r) => {
      const v = await shared(balanceKey(`${r.coin.toLowerCase()}-a`, r.address), { ...CACHE_TIMES.balance, force: input.fresh, good: (x) => x.balance !== null },
        () => fetchExtraReading(r.coin as never, r.address));
      r.balance = v.balance;
      r.arriving = v.arriving;
    }));
    // USD₮ on TON (Tether's jetton) lives at the same TON pocket address.
    const ton = rows.find((r) => r.coin === "TON");
    if (ton) {
      const { usdtTonBalance } = await import("./ton-usdt.server");
      const v = await shared(balanceKey("usdt-ton", ton.address), { ...CACHE_TIMES.balance, force: input.fresh, good: (x) => x.balance !== null },
        async () => { const u = await usdtTonBalance(ton.address); return { balance: u === null ? null : Number(u) / 1e6, arriving: 0 }; });
      rows.push({ coin: "USDT_TON", address: ton.address, balance: v.balance, arriving: 0 });
    }
    // TRC-20 USDT shares the TRX address, never its native balance.
    const trx = rows.find((r) => r.coin === "TRX");
    if (trx) {
      const { usdtTronBalance } = await import("./tron-usdt.server");
      const v = await shared(balanceKey("usdt-tron", trx.address), { ...CACHE_TIMES.balance, force: input.fresh, good: (x) => x.balance !== null },
        async () => { const u = await usdtTronBalance(trx.address); return { balance: u === null ? null : Number(u) / 1e6, arriving: 0 }; });
      rows.push({ coin: "USDT_TRON", address: trx.address, balance: v.balance, arriving: 0 });
    }
    // Official Solana USDC/USDT share the SOL address, never its native balance.
    const sol = rows.find((r) => r.coin === "SOL");
    if (sol) {
      const { solSplBalance } = await import("./solana-spl.server");
      for (const symbol of ["USDC", "USDT"] as const) {
        const key = symbol === "USDC" ? "usdc-sol" : "usdt-sol";
        const v = await shared(balanceKey(key, sol.address), { ...CACHE_TIMES.balance, force: input.fresh, good: (x) => x.balance !== null },
          async () => { const u = await solSplBalance(sol.address, symbol); return { balance: u === null ? null : Number(u) / 1e6, arriving: 0 }; });
        rows.push({ coin: `${symbol}_SOL`, address: sol.address, balance: v.balance, arriving: 0 });
      }
    }
    // Monero: read from the last scan by Seeds' Monero server (display only; sends read live).
    const xmr = extraPocketAddresses(data).XMR;
    if (xmr) {
      const { moneroServerReady } = await import("@/lib/monero/rpc.server");
      if (moneroServerReady()) {
        const { data: link } = await supabaseAdmin.from("hme_links").select("id").eq("user_id", context.userId).eq("status", "active").maybeSingle();
        if (link) {
          const { requestWatch, storedReading } = await import("@/lib/monero/wallet.server");
          await requestWatch(context.userId, link.id, xmr);
          const r = await storedReading(link.id);
          rows.push({ coin: "XMR", address: xmr, balance: r.balance, arriving: r.arriving });
        }
      }
    }
    return rows;
  });
