import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export const getChainSnapshot = createServerFn({ method: "GET" }).handler(async () => {
  const { fetchChainSnapshot } = await import("./txc.server");
  const { shared } = await import("./cache/shared-cache.server");
  const { CACHE_TIMES } = await import("./cache/shared-cache-rules");
  return shared("txc:chain", { ...CACHE_TIMES.nodeStatus, good: (s) => s.online }, () => fetchChainSnapshot());
});

export const getAddressStats = createServerFn({ method: "GET" })
  .inputValidator((input) =>
    z.object({ address: z.string().trim().min(20).max(120), fresh: z.boolean().optional() }).parse(input),
  )
  .handler(async ({ data }) => {
    await (await import("./ip-rate.server")).requireIpAllowance("balance", (await import("./ip-rate")).IP_LIMITS.balance);
    const { txcDisplayStats } = await import("./txc-balance.server");
    const { sharedStamped } = await import("./cache/shared-cache.server");
    const { CACHE_TIMES, balanceKey, staleStamp } = await import("./cache/shared-cache-rules");
    // Display only; sends read the chain live.
    // `arriving` = TXC still waiting for a block from someone else, only for the grey note.
    const r = await sharedStamped(balanceKey("txc", data.address), { ...CACHE_TIMES.balance, force: data.fresh, good: (s) => s.online }, async () => {
      const { fetchArrivingFor } = await import("./utxo/io.server");
      // Audit BL1: when the explorer can't answer, Seeds' own node is asked instead.
      const [stats, arriving] = await Promise.all([txcDisplayStats(data.address), fetchArrivingFor("txc", data.address).catch(() => 0)]);
      return { ...stats, arriving };
    });
    // `asOf` is set only when this is an older copy (audit BL1).
    return { ...r.value, asOf: staleStamp(Date.now(), r.at, CACHE_TIMES.balance.freshMs) };
  });
