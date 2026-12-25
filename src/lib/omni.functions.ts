import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const addressInput = (input: unknown) =>
  z.object({ address: z.string().trim().min(20).max(120) }).parse(input);

/** Public TSD dashboard payload: property facts, supply, holders. */
export const getTsdSnapshot = createServerFn({ method: "GET" }).handler(async () => {
  const { fetchTsdSnapshot } = await import("./omni.server");
  return fetchTsdSnapshot();
});

/** TSD balance for a single TEXITcoin address. */
export const getTsdBalance = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.object({ address: z.string().trim().min(20).max(120), fresh: z.boolean().optional() }).parse(input),
  )
  .handler(async ({ data }) => {
    await (await import("./ip-rate.server")).requireIpAllowance("balance", (await import("./ip-rate")).IP_LIMITS.balance);
    const { fetchOmniBalance, fetchOmniArriving } = await import("./omni.server");
    const { sharedStamped } = await import("./cache/shared-cache.server");
    const { CACHE_TIMES, balanceKey, staleStamp } = await import("./cache/shared-cache-rules");
    // Display only; sends and P2P set-asides read the chain live. `arriving` = TSD still
    // waiting for a block, shown as a note and never added to the balance.
    const r = await sharedStamped(balanceKey("tsd", data.address), { ...CACHE_TIMES.balance, force: data.fresh, good: (b) => b.online }, async () => {
      const [b, arriving] = await Promise.all([fetchOmniBalance(data.address), fetchOmniArriving(data.address)]);
      return { ...b, arriving };
    });
    return { ...r.value, asOf: staleStamp(Date.now(), r.at, CACHE_TIMES.balance.freshMs) };
  });

/** Wrapped-asset balances (wBTC/wLTC/wETH) for a TEXITcoin address. */
export const getWrappedBalances = createServerFn({ method: "POST" })
  .inputValidator(addressInput)
  .handler(async ({ data }) => {
    await (await import("./ip-rate.server")).requireIpAllowance("balance", (await import("./ip-rate")).IP_LIMITS.balance);
    const { fetchOmniBalance } = await import("./omni.server");
    const { OMNI_LEG_IDS, omniLegAsset, RETIRED_LEG_IDS } = await import("@/lib/chains");
    return Promise.all(
      OMNI_LEG_IDS.filter((id) => id !== "tsd" && !RETIRED_LEG_IDS.includes(id)).map(async (id) => {
        const { symbol, propertyId } = omniLegAsset(id);
        const res = await fetchOmniBalance(data.address, propertyId);
        return { symbol, balance: res.balance, online: res.online };
      }),
    );
  });

/** TSD balances for several addresses at once (savings + trading branch). */
export const getTsdBalances = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z.object({ addresses: z.array(z.string().trim().min(20).max(120)).max(10) }).parse(input),
  )
  .handler(async ({ data }) => {
    await (await import("./ip-rate.server")).requireIpAllowance("balance", (await import("./ip-rate")).IP_LIMITS.balance);
    const { fetchOmniBalance } = await import("./omni.server");
    return Promise.all(data.addresses.map((a) => fetchOmniBalance(a)));
  });
