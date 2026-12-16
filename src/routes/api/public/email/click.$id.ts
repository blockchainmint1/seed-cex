import { createFileRoute } from "@tanstack/react-router";
import { readTrackedUrl } from "@/lib/email/links";
import { IP_LIMITS } from "@/lib/ip-rate";

/**
 * Link in an email sent from Admin → Communication. Forwards to the original
 * link only when the signature proves Seeds put that exact link in that exact
 * email, so this can't be used to bounce people to another site. The click is
 * counted first (no IP address or device is kept); counting never blocks the
 * redirect.
 */
export const Route = createFileRoute("/api/public/email/click/$id")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const secret = process.env["EMAIL_LINK_SECRET"];
        const q = new URL(request.url).searchParams;
        const target = secret ? readTrackedUrl(secret, params.id, q.get("u") ?? "", q.get("s") ?? "") : null;
        if (!target) return new Response("This link isn't valid.", { status: 400, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
        try {
          const { ipAllowed } = await import("@/lib/ip-rate.server");
          if (await ipAllowed("email-click", request.headers, IP_LIMITS.emailClick)) {
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            const { error } = await supabaseAdmin.rpc("record_email_click", { _message: params.id, _url: target });
            if (error) console.error("[email-click] not counted", error.message);
          }
        } catch (e) {
          console.error("[email-click] not counted", e instanceof Error ? e.message : e);
        }
        return new Response(null, { status: 302, headers: { location: target, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
      },
    },
  },
});
