import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

const openInput = (input: unknown) =>
  z
    .object({
      baseSymbol: z.string().trim().min(2).max(12),
      amount: z.number().positive().max(1e9),
      /** Wrap: where a refund goes. Unwrap: where native coin is delivered. */
      counterpartyAddress: z.string().trim().min(20).max(120),
    })
    .parse(input);

/** Issuer health and published reserve-vs-supply figures. */
export const getWrapDesk = createServerFn({ method: "GET" }).handler(async () => {
  const { getWrapDeskStatus } = await import("./wrap.server");
  return getWrapDeskStatus();
});

/** Open a wrap: native coin in, wrapped asset minted to the trading branch. */
export const openWrapOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(openInput)
  .handler(async ({ data, context }) => {
    const { createWrapOrder } = await import("./wrap.server");
    return createWrapOrder(
      context.userId,
      data.baseSymbol,
      data.amount,
      data.counterpartyAddress,
    );
  });

/** Open an unwrap: wrapped asset burned, native coin released to the user. */
export const openUnwrapOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(openInput)
  .handler(async ({ data, context }) => {
    const { createUnwrapOrder } = await import("./wrap.server");
    return createUnwrapOrder(
      context.userId,
      data.baseSymbol,
      data.amount,
      data.counterpartyAddress,
    );
  });

/**
 * Wrap the balance already sitting on the caller's own trading branch.
 * No amount, no refund address — the branch is the refund address.
 */
export const wrapMyBranchBalance = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        baseSymbol: z.string().trim().min(2).max(12),
        payoutAddress: z.string().trim().min(20).max(120).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { wrapBranchBalance } = await import("./wrap.server");
    return wrapBranchBalance(context.userId, data.baseSymbol, data.payoutAddress);
  });

/** Native BTC balance at an address (deposit branch). */
export const getBtcBalance = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.object({ address: z.string().trim().min(20).max(120), fresh: z.boolean().optional() }).parse(input),
  )
  .handler(async ({ data }) => {
    await (await import("./ip-rate.server")).requireIpAllowance("balance", (await import("./ip-rate")).IP_LIMITS.balance);
    const { fetchBtcBalance, fetchBtcArriving } = await import("./btc/io.server");
    const { sharedStamped } = await import("./cache/shared-cache.server");
    const { CACHE_TIMES, balanceKey, staleStamp } = await import("./cache/shared-cache-rules");
    // `arriving` = BTC still waiting for a block, only for the grey note (never the balance).
    const r = await sharedStamped(balanceKey("btc", data.address), { ...CACHE_TIMES.balance, force: data.fresh, good: (b) => b.online }, async () => {
      const b = await fetchBtcBalance(data.address);
      const arriving = b.online && (b.waitingTxs ?? 0) > 0 ? await fetchBtcArriving(data.address) : 0;
      return { ...b, arriving };
    });
    return { ...r.value, asOf: staleStamp(Date.now(), r.at, CACHE_TIMES.balance.freshMs) };
  });

/** Re-poll a single order against the issuer. */
export const syncWrapOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { refreshWrapOrder } = await import("./wrap.server");
    return refreshWrapOrder(context.userId, data.id);
  });

/** The caller's wrap/unwrap history. */
export const listMyWrapOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { listWrapOrders } = await import("./wrap.server");
    return listWrapOrders(context.userId);
  });
