import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { requireAdmin } from "./admin-guard";
import { z } from "zod";

export async function brainAnalysisResponse(request: Request): Promise<Response> {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return new Response("Sign in required.", { status: 401 });
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  const url = process.env["SUPABASE_URL"];
  if (!key || !url) return new Response("Sign-in verification unavailable.", { status: 503 });
  const caller = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await caller.auth.getClaims(token);
  if (error || !data?.claims?.sub) return new Response("Sign in required.", { status: 401 });
  try {
    await requireAdmin({ supabase: caller, userId: data.claims.sub, claims: data.claims });
  } catch {
    return new Response("Unlock your admin console first.", { status: 403 });
  }
  let id: string;
  try {
    const body = await request.text();
    if (body.length > 1000) return new Response("Request too large.", { status: 413 });
    id = z.object({ id: z.string().uuid() }).parse(JSON.parse(body)).id;
  } catch {
    return new Response("Invalid conversation.", { status: 400 });
  }
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let connected = true;
      const send = (type: string, message: string) => {
        if (connected)
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify({ type, message })}\n`));
          } catch {
            connected = false;
          }
      };
      send("progress", "Reading your filed conversation…");
      // Keep the HTTP stream active while the model reasons; never abort or replay inference.
      const heartbeat = setInterval(() => send("heartbeat", "Analysis is still running…"), 10000);
      try {
        const { analyzeConversation } = await import("./brain.server");
        const result = await analyzeConversation(id, (message) => send("progress", message));
        send(
          "done",
          result.started
            ? "Analysis saved."
            : "This conversation is already analyzed or awaiting review.",
        );
      } catch {
        send("error", "Analysis needs review. Original preserved; no automatic retry was made.");
      } finally {
        clearInterval(heartbeat);
        if (connected)
          try {
            controller.close();
          } catch {
            /* browser disconnected; no inference replay */
          }
      }
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
