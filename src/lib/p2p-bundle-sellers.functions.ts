import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/admin-guard";
import { BUNDLES, bundleListingCoverage, bundleSellerReviewProblem, type BundleSellerStatus } from "@/lib/billing/bundles";
import { P2P_ASSET_IDS, type P2pAsset } from "@/lib/p2p-config";

const db = async () => (await import("@/integrations/supabase/client.server")).supabaseAdmin;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A trader asks to supply bundles. Approval never reserves coins or opens an order. */
export const requestBundleSeller = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const admin = await db();
    const { data: existing } = await admin.from("p2p_bundle_sellers").select("status").eq("user_id", context.userId).maybeSingle();
    const { data: result, error } = await admin.rpc("request_p2p_bundle_seller", { _user: context.userId });
    if (error) throw new Error("Couldn't send your application. Please try again.");
    if (result === "no_profile") throw new Error("Create your P2P trader profile first.");
    if (result === "closed") throw new Error("This account is closed.");
    if (result !== "requested" && result !== "approved") throw new Error("Couldn't send your application. Please try again.");
    if (result === "requested" && existing?.status !== "requested") {
      const [{ data: profile }, { tellListingAdmins }] = await Promise.all([
        admin.from("p2p_profiles").select("handle").eq("user_id", context.userId).maybeSingle(),
        import("@/lib/listing-pay.server"),
      ]);
      await tellListingAdmins(`📦 <b>P2P bundle seller application</b>\n${esc(profile?.handle ?? "A trader")} asked to supply starter bundles. Review it in Admin → Bundles.`).catch(() => {});
    }
    return { status: result as BundleSellerStatus };
  });

export type AdminBundleSellerRow = {
  userId: string;
  handle: string;
  status: BundleSellerStatus;
  adminNote: string | null;
  requestedAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  activeAssets: P2pAsset[];
  stats: { trades: number; completionRate: number; score: number; avgReleaseMin: number | null } | null;
  coverage: ReturnType<typeof bundleListingCoverage>[];
};

/** Admin-only review list. Public visitors and ordinary members cannot read applications or history. */
export const adminListBundleSellers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context as never);
    const admin = await db();
    const [{ data: sellers, error }, { data: events, error: eventsError }] = await Promise.all([
      admin.from("p2p_bundle_sellers").select("user_id, status, admin_note, requested_at, reviewed_at, reviewed_by").order("requested_at", { ascending: false }).limit(500),
      admin.from("p2p_bundle_seller_events").select("id, seller_id, actor_id, action, note, created_at").order("created_at", { ascending: false }).limit(100),
    ]);
    if (error || eventsError) throw new Error("Couldn't load bundle seller applications.");
    const ids = [...new Set((sellers ?? []).map((s) => s.user_id))];
    const [{ data: offers }, { namesFor }, { statsFor }] = await Promise.all([
      ids.length ? admin.from("p2p_offers").select("seller_id, asset").in("seller_id", ids).eq("side", "sell").eq("active", true).is("removed_at", null) : Promise.resolve({ data: [] as { seller_id: string; asset: string }[] }),
      import("@/lib/p2p-offers.server"),
      import("@/lib/p2p.server"),
    ]);
    const names = await namesFor([...new Set([...ids, ...(events ?? []).map((e) => e.actor_id)])]);
    const stats = await statsFor(ids);
    const rows: AdminBundleSellerRow[] = (sellers ?? []).map((s) => {
      const activeAssets = [...new Set((offers ?? []).filter((o) => o.seller_id === s.user_id && (P2P_ASSET_IDS as readonly string[]).includes(o.asset)).map((o) => o.asset as P2pAsset))];
      const stat = stats[s.user_id];
      return {
        userId: s.user_id,
        handle: names[s.user_id] ?? "Trader",
        status: s.status as BundleSellerStatus,
        adminNote: s.admin_note,
        requestedAt: s.requested_at,
        reviewedAt: s.reviewed_at,
        reviewedBy: s.reviewed_by ? (names[s.reviewed_by] ?? "Admin") : null,
        activeAssets,
        stats: stat ? { trades: stat.trades, completionRate: stat.completionRate, score: stat.score, avgReleaseMin: stat.avgReleaseMin } : null,
        coverage: BUNDLES.map((b) => bundleListingCoverage(b, activeAssets)),
      };
    });
    return {
      rows,
      events: (events ?? []).map((e) => ({
        id: e.id,
        seller: names[e.seller_id] ?? "Trader",
        actor: names[e.actor_id] ?? "Admin",
        action: e.action as BundleSellerStatus,
        note: e.note,
        at: e.created_at,
      })),
    };
  });

/** Admin approval, pause or refusal. The database also checks the admin role and appends the decision. */
export const adminReviewBundleSeller = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ userId: z.string().uuid(), action: z.enum(["approve", "pause", "decline"]), note: z.string().trim().max(1000).default("") }).parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const problem = bundleSellerReviewProblem(data.action, data.note);
    if (problem) throw new Error(problem);
    const admin = await db();
    const { data: result, error } = await admin.rpc("review_p2p_bundle_seller", {
      _actor: context.userId, _target: data.userId, _action: data.action, _note: data.note,
    });
    if (error) throw new Error("Couldn't save that review. No decision was recorded.");
    if (result === "missing") throw new Error("That seller application no longer exists.");
    if (result === "not_admin") throw new Error("Admin access is required.");
    if (result === "note_required") throw new Error("Add a short reason for the seller.");
    if (result !== "approved" && result !== "paused" && result !== "declined" && result !== "unchanged") throw new Error("Couldn't save that review.");
    if (result !== "unchanged") {
      const { notifyUser } = await import("@/lib/telegram.server");
      const line = result === "approved"
        ? "✅ You're approved as a P2P bundle seller. Your funds must still pass the all-coin check for each order; bundle sales are not open yet."
        : result === "paused"
          ? `⏸ Your P2P bundle seller approval is paused.${data.note ? ` Reason: ${esc(data.note)}` : ""}`
          : `Your P2P bundle seller application was not approved.${data.note ? ` Reason: ${esc(data.note)}` : ""}`;
      await notifyUser(data.userId, "notify_p2p", line).catch(() => {});
    }
    return { status: (result === "unchanged" ? data.action === "approve" ? "approved" : data.action === "pause" ? "paused" : "declined" : result) as BundleSellerStatus };
  });
