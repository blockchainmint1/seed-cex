import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "./admin-guard";
import { coinWaitlistInput } from "./coin-waitlist";

export const joinCoinWaitlist = createServerFn({ method: "POST" })
  .inputValidator((d) => coinWaitlistInput.parse(d))
  .handler(async ({ data }) => {
    // The invisible field catches ordinary form bots; never disclose list membership.
    if (data.website) return { ok: true };
    const { requireIpAllowance } = await import("./ip-rate.server");
    const { IP_LIMITS } = await import("./ip-rate");
    await requireIpAllowance("coin-waitlist", IP_LIMITS.igniteInterest);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.rpc("join_seeds_coin_waitlist", { _email: data.email });
    if (error) throw new Error("Couldn't save your request. Please try again.");
    return { ok: true };
  });

export const getCoinWaitlist = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ q: z.string().max(100), page: z.number().int().min(0).max(100000) }).parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { listCoinWaitlist } = await import("./coin-waitlist.server");
    return listCoinWaitlist(data.q, data.page);
  });

export const unsubscribeCoinWaitlist = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("seeds_coin_waitlist").update({ unsubscribed_at: new Date().toISOString() }).eq("id", data.id).is("unsubscribed_at", null);
    if (error) throw new Error("Couldn't save that change.");
    return { ok: true };
  });