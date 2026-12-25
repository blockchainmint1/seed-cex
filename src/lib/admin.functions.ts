import { createServerFn } from "@tanstack/react-start";
import { adminGate, adminUnlockedUntil, hasAdminRole, requireAdmin, type AdminGate } from "./admin-guard";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { OPEN_TRADE_STATUSES, overviewReadProblem, totalsFromDatabase } from "./admin-accounts";
import { collectByKey } from "./market-stats";

export type AdminAccountRow = {
  userId: string;
  displayName: string;
  createdAt: string;
  hasVault: boolean;
  /** Has an active HME trading-pocket link (addresses below are then that pocket's). */
  linked: boolean;
  txcAddress: string | null;
  evmAddress: string | null;
  activeAuthorizations: number;
  authorizedCap: number;
  openOrders: number;
  trades: number;
  tradedQuoteValue: number;
  lastActivity: string | null;
  /** Set when a trade payment this member sent vanished (audit #3 A1); exchange trading is paused. */
  tradingFrozenAt: string | null;
  tradingFrozenReason: string | null;
  /** Placing orders is paused until then after repeated failed matches on their side (audit R2). */
  orderPausedUntil: string | null;
};

export type AdminTradeRow = {
  id: string;
  pair: string;
  side: string;
  price: number;
  amount: number;
  status: string;
  makerId: string | null;
  takerId: string | null;
  createdAt: string;
  expiresAt: string;
  legs: { leg: string; status: string; txid: string | null }[];
};

export type AdminOrderRow = {
  id: string;
  pair: string;
  side: string;
  price: number;
  amount: number;
  filled: number;
  status: string;
  userId: string | null;
  createdAt: string;
};

export type AdminOverview = {
  generatedAt: string;
  totals: {
    accounts: number;
    vaults: number;
    activeAuthorizations: number;
    authorizedCapTotal: number;
    openOrders: number;
    openTrades: number;
    trades24h: number;
    tradesAll: number;
    tradedQuoteValue24h: number;
    tradedQuoteValueAll: number;
    failedLegs: number;
    pendingLegs: number;
    apiKeys: number;
    withdrawals: number;
  };
  openTrades: AdminTradeRow[];
  recentTrades: AdminTradeRow[];
  openOrders: AdminOrderRow[];
};


export const amIAdmin = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<boolean> => {
    const { data } = await context.supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId)
      .eq("role", "admin")
      .maybeSingle();
    return Boolean(data);
  });

/**
 * The admin console's lock state: not an admin, needs two-factor set up,
 * needs a code, or unlocked (and until when). Read from the signed session.
 */
export const getAdminGate = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ gate: AdminGate; unlockedUntil: number | null }> => {
    const nowSec = Math.floor(Date.now() / 1000);
    if (!(await hasAdminRole(context as never))) return { gate: "not_admin", unlockedUntil: null };
    const claims = context.claims as never;
    const until = adminUnlockedUntil(claims, nowSec);
    if (until) return { gate: "ok", unlockedUntil: until };
    const { hasTwoFactor } = await import("./two-factor.server");
    return { gate: adminGate({ isAdmin: true, twoFactorOn: await hasTwoFactor(context.userId), claims, nowSec }), unlockedUntil: null };
  });

export const getAdminOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminOverview> => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const since = new Date(Date.now() - 86_400_000).toISOString();

    // SEEDS-007: totals come from one database read over every trade (admin_trade_totals, no row
    // ceiling). The lists below are read whole, by key; a list that is too long to read whole
    // fails the page instead of being cut short. "Recent trades" is only a list and feeds no total.
    type Keyed = { id: string };
    const whole = async <T extends Keyed>(read: (after: string | null, limit: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[] | null> => {
      const r = await collectByKey<T>(async (after, limit) => { const page = await read(after, limit); return page.error ? null : (page.data ?? []); }, (row) => row.id);
      return r.ok ? r.rows : null;
    };
    const newest = <T extends { created_at: string; id: string }>(rows: T[] | null) => rows && [...rows].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at) || (x.id < y.id ? -1 : 1));
    const [totalsRead, openTradesRaw, openOrdersRaw, delegationList, escrowList] = await Promise.all([
      supabaseAdmin.rpc("admin_trade_totals", { _since: since }),
      whole((after, limit) => { const q = supabaseAdmin.from("trades").select("id, pair, side, price, amount, status, maker_id, taker_id, created_at, expires_at").in("status", [...OPEN_TRADE_STATUSES]); return (after ? q.gt("id", after) : q).order("id").limit(limit); }),
      whole((after, limit) => { const q = supabaseAdmin.from("orders").select("id, user_id, pair, side, price, amount, filled, status, created_at").in("status", ["open", "partial"]); return (after ? q.gt("id", after) : q).order("id").limit(limit); }),
      whole((after, limit) => { const q = supabaseAdmin.from("wallet_delegations").select("id, user_id, asset, chain, max_amount, expires_at, revoked_at").is("revoked_at", null); return (after ? q.gt("id", after) : q).order("id").limit(limit); }),
      whole((after, limit) => { const q = supabaseAdmin.from("escrows").select("id, trade_id, leg, status, release_txid"); return (after ? q.gt("id", after) : q).order("id").limit(limit); }),
    ]);
    const openTradeList = newest(openTradesRaw), openOrderList = newest(openOrdersRaw);
    const totalsRow = totalsRead.error ? null : totalsRead.data?.[0] ?? null;

    const [profiles, wallets, trades, apiKeys, withdrawals] =
      await Promise.all([
        // Counts only: the Accounts tab pages members in the database (getAdminAccounts).
        supabaseAdmin.from("profiles").select("id", { count: "exact", head: true }),
        supabaseAdmin.from("wallets").select("id", { count: "exact", head: true }),
        supabaseAdmin
          .from("trades")
          .select(
            "id, pair, side, price, amount, status, maker_id, taker_id, created_at, expires_at",
          )
          .order("created_at", { ascending: false })
          .limit(50),
        supabaseAdmin.from("api_keys").select("id", { count: "exact", head: true }),
        supabaseAdmin.from("withdrawals").select("id", { count: "exact", head: true }),
      ]);

    const problem = overviewReadProblem({
      "trade totals": totalsRow ? { error: null } : null, "open trades": openTradeList ? { error: null } : null, "open orders": openOrderList ? { error: null } : null,
      authorizations: delegationList ? { error: null } : null, "trade legs": escrowList ? { error: null } : null,
      accounts: profiles, wallets, "recent trades": trades, "API keys": apiKeys, withdrawals,
    });
    if (problem) { console.error("[admin] overview", problem); throw new Error(problem); }
    const delegationRows = delegationList!;
    const orderRows = openOrderList!;
    const tradeRows = trades.data ?? [];
    const escrowRows = escrowList!;
    const totals = totalsFromDatabase(totalsRow!);

    const now = Date.now();
    const liveDelegations = delegationRows.filter(
      (d) => !d.revoked_at && new Date(d.expires_at).getTime() > now,
    );

    const legsByTrade = new Map<string, { leg: string; status: string; txid: string | null }[]>();
    for (const e of escrowRows) {
      const list = legsByTrade.get(e.trade_id) ?? [];
      list.push({ leg: e.leg, status: e.status, txid: e.release_txid ?? null });
      legsByTrade.set(e.trade_id, list);
    }

    const mapTrade = (t: (typeof tradeRows)[number]): AdminTradeRow => ({
      id: t.id,
      pair: t.pair,
      side: t.side,
      price: Number(t.price),
      amount: Number(t.amount),
      status: t.status,
      makerId: t.maker_id,
      takerId: t.taker_id,
      createdAt: t.created_at,
      expiresAt: t.expires_at,
      legs: legsByTrade.get(t.id) ?? [],
    });

    const openTradeRows = openTradeList!;

    return {
      generatedAt: new Date().toISOString(),
      totals: {
        accounts: profiles.count ?? 0,
        vaults: wallets.count ?? 0,
        activeAuthorizations: liveDelegations.length,
        authorizedCapTotal: liveDelegations.reduce((a, d) => a + Number(d.max_amount ?? 0), 0),
        openOrders: orderRows.length,
        ...totals,
        failedLegs: escrowRows.filter((e) => /fail/.test(e.status)).length,
        pendingLegs: escrowRows.filter((e) => /awaiting|funding|confirmed/.test(e.status)).length,
        apiKeys: apiKeys.count ?? 0,
        withdrawals: withdrawals.count ?? 0,
      },
      openTrades: openTradeRows.slice(0, 100).map(mapTrade),
      recentTrades: tradeRows.slice(0, 50).map(mapTrade),
      openOrders: orderRows
        .slice(0, 100)
        .map((o) => ({
          id: o.id,
          pair: o.pair,
          side: o.side,
          price: Number(o.price),
          amount: Number(o.amount),
          filled: Number(o.filled),
          status: o.status,
          userId: o.user_id,
          createdAt: o.created_at,
        })),
    };
  });

/** Lift a trading freeze after reviewing the vanished payment. Admin only; logged on the trade. */
export const liftTradingFreeze = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { userId: string }) => {
    if (!d || typeof d.userId !== "string" || !/^[0-9a-f-]{36}$/i.test(d.userId)) throw new Error("Pick a member");
    return { userId: d.userId };
  })
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: p } = await supabaseAdmin.from("profiles").select("trading_frozen_at, trading_frozen_trade").eq("id", data.userId).maybeSingle();
    if (!p?.trading_frozen_at) return { ok: true, changed: false };
    await supabaseAdmin.from("profiles").update({ trading_frozen_at: null, trading_frozen_reason: null, trading_frozen_trade: null }).eq("id", data.userId);
    if (p.trading_frozen_trade) {
      await supabaseAdmin.from("trade_events").insert({
        trade_id: p.trading_frozen_trade, actor_id: context.userId, event: "trading_freeze_lifted",
        detail: { member: data.userId, frozen_at: p.trading_frozen_at },
      });
    }
    return { ok: true, changed: true };
  });

/** Let a member place orders again after the repeat-failure pause (audit R2). Logged on their newest failed trade. */
export const clearOrderPause = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { userId: string }) => {
    if (!d || typeof d.userId !== "string" || !/^[0-9a-f-]{36}$/i.test(d.userId)) throw new Error("Pick a member");
    return { userId: d.userId };
  })
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { orderPauseFor } = await import("./order-pause.server");
    const pause = await orderPauseFor(data.userId);
    if (!pause.paused) return { ok: true, changed: false };
    await supabaseAdmin.from("profiles").update({ order_pause_cleared_at: new Date().toISOString() }).eq("id", data.userId);
    if (pause.lastTradeId) {
      await supabaseAdmin.from("trade_events").insert({
        trade_id: pause.lastTradeId, actor_id: context.userId, event: "order_pause_cleared",
        detail: { member: data.userId, failures: pause.count },
      });
    }
    return { ok: true, changed: true };
  });

// ---- Ignite class registrations (admin only) ----

export type AdminIgniteRow = {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  status: string;
  method: string;
  paidAsset: string | null;
  paidChain: string | null;
  paidUsd: number | null;
  invoiceId: string | null;
  payerName: string | null;
  refCode: string | null;
  hmLinked: boolean;
  createdAt: string;
  confirmedAt: string | null;
  marketingOptIn: boolean;
  lastEmailedAt: string | null;
  lastReminderAt: string | null;
  emails: { kind: string; subject: string; status: string; sentAt: string }[];
  classId: string | null;
  userId: string;
  amountUsd: number;
  minerDiscountUsd: number;
  minerMark: boolean | null;
  hidden: boolean;
  /** TSD lives on TXC (Omni), so this is the member's pocket TXC address. */
  tsdAddress: string | null;
  evmAddress: string | null;
};

export type AdminIgniteClass = { id: string; slug: string; name: string; status: string; capacity: number; held: number; confirmed: number; dates: string; time: string | null; feeUsd: number; depositUsd: number };

export const getAdminIgnite = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { CLASS_COLS, toPublic, seatsHeldByClass } = await import("./ignite-classes.server");
    const { dateRangeLabel, sharedTimeLabel } = await import("./ignite-classes");
    const [{ data: regs }, { data: links }, { data: mails }, { data: classRows }, held, { data: marks }] = await Promise.all([
      supabaseAdmin.from("ignite_registrations")
        .select("id, user_id, class_id, amount_usd, miner_discount_usd, full_name, email, country_code, phone, status, payment_method, paid_asset, paid_chain, paid_amount_usd, invoice_id, ref_code, hm_member_id, created_at, confirmed_at, marketing_opt_in, hidden_at")
        .order("created_at", { ascending: false }),
      supabaseAdmin.from("ignite_peer_links").select("registration_id, payer_name, status").eq("status", "paid"),
      supabaseAdmin.from("ignite_admin_emails").select("registration_id, kind, subject, status, sent_at").order("sent_at", { ascending: false }).limit(2000),
      supabaseAdmin.from("ignite_classes").select(CLASS_COLS).order("starts_at", { ascending: true, nullsFirst: false }),
      seatsHeldByClass(),
      supabaseAdmin.from("ignite_miner_marks").select("user_id, is_miner"),
    ]);
    // Pocket addresses from each student's current active link (saved at link time).
    const userIds = [...new Set((regs ?? []).map((r) => r.user_id))];
    const addrBy = new Map<string, { tsd: string | null; evm: string | null }>();
    if (userIds.length) {
      const { data: active } = await supabaseAdmin.from("hme_links").select("id, user_id, created_at")
        .in("user_id", userIds).eq("status", "active").order("created_at", { ascending: false });
      const linkFor = new Map<string, string>();
      for (const l of active ?? []) if (!linkFor.has(l.user_id)) linkFor.set(l.user_id, l.id);
      const linkIds = [...linkFor.values()];
      if (linkIds.length) {
        const { data: saved } = await supabaseAdmin.from("pocket_addresses").select("user_id, link_id, coin, address")
          .in("link_id", linkIds).in("coin", ["TXC", "EVM"]);
        for (const a of saved ?? []) {
          if (linkFor.get(a.user_id) !== a.link_id) continue;
          const cur = addrBy.get(a.user_id) ?? { tsd: null, evm: null };
          if (a.coin === "TXC") cur.tsd = a.address; else cur.evm = a.address;
          addrBy.set(a.user_id, cur);
        }
      }
    }
    const markBy = new Map((marks ?? []).map((m) => [m.user_id, m.is_miner]));
    const payer = new Map((links ?? []).map((l) => [l.registration_id, l.payer_name]));
    const mailsBy = new Map<string, { kind: string; subject: string; status: string; sentAt: string }[]>();
    for (const m of mails ?? []) {
      const list = mailsBy.get(m.registration_id) ?? [];
      list.push({ kind: m.kind, subject: m.subject, status: m.status, sentAt: m.sent_at });
      mailsBy.set(m.registration_id, list);
    }
    const rows: AdminIgniteRow[] = (regs ?? []).map((r) => ({
      id: r.id, fullName: r.full_name, email: r.email, phone: `${r.country_code} ${r.phone}`, status: r.status,
      method: r.payment_method, paidAsset: r.paid_asset, paidChain: r.paid_chain,
      paidUsd: r.paid_amount_usd == null ? null : Number(r.paid_amount_usd), invoiceId: r.invoice_id,
      payerName: payer.get(r.id) ?? null, refCode: r.ref_code, hmLinked: !!r.hm_member_id,
      createdAt: r.created_at, confirmedAt: r.confirmed_at, marketingOptIn: !!r.marketing_opt_in,
      lastEmailedAt: mailsBy.get(r.id)?.find((m) => m.status === "sent")?.sentAt ?? null,
      lastReminderAt: mailsBy.get(r.id)?.find((m) => m.kind === "reminder" && m.status === "sent")?.sentAt ?? null,
      emails: (mailsBy.get(r.id) ?? []).slice(0, 10),
      classId: r.class_id, userId: r.user_id, amountUsd: Number(r.amount_usd), minerDiscountUsd: Number(r.miner_discount_usd ?? 0),
      minerMark: markBy.get(r.user_id) ?? null, hidden: !!r.hidden_at,
      tsdAddress: addrBy.get(r.user_id)?.tsd ?? null, evmAddress: addrBy.get(r.user_id)?.evm ?? null,
    }));
    const confirmed = rows.filter((r) => r.status === "confirmed").length;
    const classes: AdminIgniteClass[] = (classRows ?? []).map((row) => {
      const c = toPublic(row as never);
      return {
        id: c.id, slug: c.slug, name: c.name, status: c.status, capacity: c.capacity, held: held.get(c.id) ?? 0,
        confirmed: rows.filter((r) => r.classId === c.id && r.status === "confirmed").length,
        dates: dateRangeLabel(c.sessions, c.timezone), time: sharedTimeLabel(c.sessions, c.timezone), feeUsd: c.feeUsd, depositUsd: c.depositUsd,
      };
    });
    return {
      classes,
      confirmed,
      pending: rows.filter((r) => !r.hidden && (r.status === "pending" || r.status === "underpaid")).length,
      canceled: rows.filter((r) => !r.hidden && r.status === "canceled").length,
      rows,
    };
  });

/**
 * Moves a seat to another class (e.g. a paid member who can't make their dates). Admin only;
 * the amount already paid stays as it was. Unpaid seats can't move while a checkout is open.
 */
export const moveIgniteSeat = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string; classId: string; confirmDraft?: boolean }) => {
    if (!/^[0-9a-f-]{36}$/i.test(d?.id ?? "") || !/^[0-9a-f-]{36}$/i.test(d?.classId ?? "")) throw new Error("Bad id");
    return { id: d.id, classId: d.classId, confirmDraft: d.confirmDraft === true };
  })
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadClass, seatsHeldByClass } = await import("./ignite-classes.server");
    const { seatMoveProblem } = await import("./ignite-classes");
    const cls = await loadClass({ id: data.classId }, true);
    if (!cls) throw new Error("Class not found.");
    const { data: cur } = await supabaseAdmin.from("ignite_registrations").select("status, class_id, user_id, invoice_expires_at").eq("id", data.id).maybeSingle();
    if (!cur) throw new Error("Registration not found.");
    if (cur.status === "canceled") throw new Error("This seat was cancelled.");
    if (cur.class_id === cls.id) throw new Error(`They're already in ${cls.name}.`);
    // Auditor K4: never into a finished or full class; a draft only with the admin's explicit OK.
    const held = (await seatsHeldByClass(cur.user_id)).get(cls.id) ?? 0;
    const problem = seatMoveProblem({ name: cls.name, status: cls.status, endsAt: cls.ends_at, capacity: cls.capacity }, held, data.confirmDraft);
    if (problem) throw new Error(problem);
    if (cur.status !== "confirmed" && cur.invoice_expires_at && new Date(cur.invoice_expires_at).getTime() > Date.now())
      throw new Error("They have a checkout open. Wait for it to finish or run out (about an hour).");
    const { error } = await supabaseAdmin.from("ignite_registrations").update({ class_id: cls.id, updated_at: new Date().toISOString() }).eq("id", data.id);
    if (error) throw new Error("Couldn't move the seat.");
    console.info("[ignite] seat moved by admin", { registration: data.id, from: cur.class_id, to: cls.id, by: context.userId });
    return { ok: true, className: cls.name };
  });

/**
 * Hides or un-hides a sign-up on the admin Registrants list. Tidying only: nothing is deleted
 * (emails, interest list and history stay), paid seats and open checkouts can't be hidden,
 * and the database un-hides a row by itself if it is ever paid.
 */
export const setIgniteSeatHidden = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string; hidden: boolean }) => {
    if (!/^[0-9a-f-]{36}$/i.test(d?.id ?? "")) throw new Error("Bad registration id");
    return { id: d.id, hidden: d.hidden === true };
  })
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { hideBlock } = await import("./ignite-admin");
    const { data: cur } = await supabaseAdmin.from("ignite_registrations").select("status, invoice_expires_at").eq("id", data.id).maybeSingle();
    if (!cur) throw new Error("Registration not found.");
    if (data.hidden) {
      const block = hideBlock(cur.status, cur.invoice_expires_at);
      if (block) throw new Error(block);
    }
    const q = supabaseAdmin.from("ignite_registrations").update({ hidden_at: data.hidden ? new Date().toISOString() : null }).eq("id", data.id);
    const { error } = await (data.hidden ? q.in("status", ["pending", "canceled"]) : q);
    if (error) throw new Error("Couldn't update the list.");
    console.info("[ignite] registrant visibility changed by admin", { registration: data.id, hidden: data.hidden, by: context.userId });
    return { ok: true };
  });

/** Cancels a seat (test or refund). Frees the seat; the money itself is refunded in NectarPay by hand. */
export const cancelIgniteSeat = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { id: string }) => {
    if (!/^[0-9a-f-]{36}$/i.test(d?.id ?? "")) throw new Error("Bad registration id");
    return { id: d.id };
  })
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { canCancelSeat } = await import("./ignite-registration");
    const { data: cur } = await supabaseAdmin.from("ignite_registrations").select("status").eq("id", data.id).maybeSingle();
    if (!cur || !canCancelSeat(cur.status)) return { ok: false };
    const now = new Date().toISOString();
    const { data: done } = await supabaseAdmin.from("ignite_registrations")
      .update({ status: "canceled", updated_at: now }).eq("id", data.id).neq("status", "canceled").select("id, status");
    // Close any still-open friend payment link so it can't be paid after cancelling.
    await supabaseAdmin.from("ignite_peer_links").update({ status: "cancelled", cancelled_at: now, updated_at: now })
      .eq("registration_id", data.id).eq("status", "active");
    console.info("[ignite] seat cancelled by admin", { registration: data.id, by: context.userId });
    return { ok: !!done?.length };
  });
