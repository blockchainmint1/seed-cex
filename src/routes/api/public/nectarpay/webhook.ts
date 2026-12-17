import { createFileRoute } from "@tanstack/react-router";

// NectarPay signed invoice events (nectar-pay.com/api §6) for Ignite seats, coin listings and member plans. Settle only on invoice.confirmed, re-checked against the API.
export const Route = createFileRoute("/api/public/nectarpay/webhook")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const raw = await request.text();
        const { verifyNectarSignature } = await import("@/lib/nectarpay.server");
        const ok = await verifyNectarSignature(request.headers.get("x-txcpay-signature"), raw, process.env.NECTARPAY_WEBHOOK_SECRET ?? "");
        if (!ok) return new Response("Unauthorized", { status: 401 });
        let ev: { id?: string; type?: string; data?: { invoice_id?: string; order_id?: string | null; chain?: string; paid_amount_usd?: number } };
        try { ev = JSON.parse(raw); } catch { return new Response("Bad request", { status: 400 }); }
        if (!ev.id || !ev.type || !ev.data?.invoice_id) return new Response("Bad request", { status: 400 });

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { error: dup } = await supabaseAdmin.from("nectarpay_events").insert({ event_id: ev.id, type: ev.type, invoice_id: ev.data.invoice_id, payload: ev as never });
        // A repeat is answered 2xx, but a settling event is still re-run: an earlier attempt may have been
        // cut off after recording the id. Confirmation is compare-and-set, so re-running is harmless.
        const { webhookNeedsWork } = await import("@/lib/nectarpay.server");
        if (dup && !webhookNeedsWork(ev.type)) return Response.json({ ok: true, duplicate: true });

        try {
          // Member-plan checkouts are their own plan_invoices rows (order id plan-<row id>).
          const { planRowForInvoice, processPlanInvoiceEvent } = await import("@/lib/billing/plans.server");
          const planRow = await planRowForInvoice(ev.data.invoice_id, ev.type, ev.data.order_id);
          if (planRow) {
            const result = await processPlanInvoiceEvent(ev.type, planRow, { invoice_id: ev.data.invoice_id, chain: ev.data.chain });
            return Response.json({ ok: true, result });
          }
          // Listing checkouts are remembered in listing_invoices (or named listing-<id> by NectarPay); everything else is Ignite.
          const { listingApplicationForInvoice, processListingInvoiceEvent } = await import("@/lib/listing-pay.server");
          const appId = await listingApplicationForInvoice(ev.data.invoice_id, ev.type);
          if (appId) {
            const result = await processListingInvoiceEvent(ev.type, appId, { invoice_id: ev.data.invoice_id, chain: ev.data.chain, paid_amount_usd: ev.data.paid_amount_usd });
            return Response.json({ ok: true, result });
          }
          const { processIgniteInvoiceEvent } = await import("@/lib/ignite-confirm.server");
          const result = await processIgniteInvoiceEvent(ev.type, { invoice_id: ev.data.invoice_id, chain: ev.data.chain, paid_amount_usd: ev.data.paid_amount_usd });
          return Response.json({ ok: true, result });
        } catch (e) {
          // Let NectarPay's retry reprocess this event.
          if (!dup) await supabaseAdmin.from("nectarpay_events").delete().eq("event_id", ev.id);
          console.error("NectarPay webhook failed", e);
          return new Response("Retry", { status: 500 });
        }
      },
    },
  },
});
