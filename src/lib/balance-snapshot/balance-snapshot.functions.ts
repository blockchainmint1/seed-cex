import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/lib/admin-guard";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Homepage "On Seeds" tile: dollar total of every linked wallet's latest daily snapshot (totals only). */
export const getPlatformBalanceTotal = createServerFn({ method: "GET" }).handler(async () => {
  const { fetchPlatformBalanceTotal } = await import("./total.server");
  const { shared } = await import("@/lib/cache/shared-cache.server");
  const { CACHE_TIMES } = await import("@/lib/cache/shared-cache-rules");
  return shared("home:platform-balance-total", CACHE_TIMES.summary, fetchPlatformBalanceTotal);
});

/** Admin only: how many wallets Seeds has read today, how many are waiting, and the figure shown. */
export const getBalanceScanStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context as never);
    const { fetchBalanceScanStatus } = await import("./snapshot.server");
    return fetchBalanceScanStatus();
  });

/**
 * Admin only: read balances now for one batch of wallets that have no reading today, and publish
 * the homepage figure once none are left. Public chain data only — never a key, never a send.
 */
export const scanBalancesNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context as never);
    const { scanBalanceSnapshotsNow } = await import("./snapshot.server");
    return scanBalanceSnapshotsNow();
  });
