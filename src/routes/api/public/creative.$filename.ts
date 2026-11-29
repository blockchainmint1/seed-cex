import { createFileRoute } from "@tanstack/react-router";
import { CREATIVE_BUCKET, CREATIVE_MAX_BYTES, creativePath } from "@/lib/ads/creative-rules";
import { isRunning } from "@/lib/ads/ad-rules";

/** Public ad artwork only. Unattached, paused and future images are never served here. */
export const Route = createFileRoute("/api/public/creative/$filename")({
  staticData: { sitemap: false },
  server: { handlers: { GET: async ({ params }) => {
    const path = `ads/${params.filename}`;
    const missing = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    if (!creativePath(path)) return missing();
    // Never use the display cache's stale fallback to authorize private artwork.
    const { createClient } = await import("@supabase/supabase-js");
    const key = process.env['SUPABASE_PUBLISHABLE_KEY'];
    const url = process.env['SUPABASE_URL'];
    if (!key || !url) return missing();
    const publicClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) headers.delete("Authorization");
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      } },
    });
    const { data: running, error: readError } = await publicClient.from("ad_placements")
      .select("image_path, starts_at, ends_at").eq("image_path", path).limit(1).maybeSingle();
    if (readError || !running || !isRunning(running, Date.now())) return missing();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.storage.from(CREATIVE_BUCKET).download(path);
    if (error || !data || data.size > CREATIVE_MAX_BYTES) return missing();
    return new Response(data, { headers: {
      "content-type": "image/png", "x-content-type-options": "nosniff",
      "cache-control": "public, max-age=30", "content-security-policy": "default-src 'none'",
    } });
  } } },
});