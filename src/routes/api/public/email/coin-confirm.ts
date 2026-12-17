import { createFileRoute } from "@tanstack/react-router";
import { coinConfirmationHash } from "@/lib/coin-confirmation";

const page = (title: string, body: string, token?: string) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title} · Seeds</title><style>body{margin:0;padding:0 20px;background:#FFF8E8;color:#002419;font-family:system-ui,sans-serif}main{max-width:480px;margin:10vh auto;background:white;border:1px solid #DCD2BC;border-radius:12px;padding:32px}p{line-height:1.6}button{background:#19ED50;color:#00170F;border:0;border-radius:12px;padding:14px;font:inherit;cursor:pointer}a{color:#0A7A35}</style></head><body><main><h1>${title}</h1><p>${body}</p>${token ? `<form method="post"><input type="hidden" name="t" value="${token}"><button type="submit">Confirm coin emails</button></form>` : ""}<p>Part of the <a href="https://honest.money">Honest Money Ecosystem</a></p><p><a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> · <a href="/manifesto">Manifesto</a></p></main></body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" } });

export const Route = createFileRoute("/api/public/email/coin-confirm")({
  staticData: { sitemap: false },
  server: { handlers: {
    // A scanner GET cannot activate a subscription. No address or membership is returned.
    GET: async ({ request }) => {
      const token = new URL(request.url).searchParams.get("t") ?? "";
      return coinConfirmationHash(token)
        ? page("Confirm SEEDS coin emails", "Press the button to receive coin pre-order updates only. This isn't an order, payment or sign-in. It won't reverse an unsubscribe.", token)
        : page("Link not recognized", "Please request a confirmation link from the coin waitlist on the Seeds homepage.");
    },
    POST: async ({ request }) => {
      if (Number(request.headers.get("content-length") ?? 0) > 1024) return new Response("Request too large", { status: 413 });
      let token = "";
      try { token = String((await request.formData()).get("t") ?? ""); } catch { return page("Link not recognized", "Please use the link in your confirmation email."); }
      const { confirmCoinEmail } = await import("@/lib/coin-confirmation.server");
      try {
        const ok = await confirmCoinEmail(token);
        return ok ? page("Your email is confirmed", "You're on the SEEDS coin waitlist for coin pre-order updates only. This isn't an order or payment. Each coin update includes an unsubscribe link.")
          : page("Link no longer available", "It may have expired, already been used, or the address may be unsubscribed. A confirmation link never reverses an unsubscribe.");
      } catch { return page("Please try again later", "We couldn't confirm right now. Your email choices haven't been changed by this page."); }
    },
  } },
});