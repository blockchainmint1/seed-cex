import { supabase } from "@/integrations/supabase/client";
import { z } from "zod";
const eventSchema = z.object({
  type: z.enum(["progress", "heartbeat", "done", "error"]),
  message: z.string(),
});
export async function streamBrainAnalysis(id: string, onProgress: (message: string) => void) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new Error("Sign in to open the conversation cabinet.");
  const response = await fetch("/api/brain-analyze", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Authorization: `Bearer ${data.session.access_token}`,
    },
    body: JSON.stringify({ id }),
  });
  if (!response.ok || !response.body)
    throw new Error(
      response.status === 403
        ? "Unlock the admin console first."
        : "Analysis could not start. Your filed original is preserved.",
    );
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let done = false;
  const consume = (line: string) => {
    if (!line.trim()) return;
    const event = eventSchema.parse(JSON.parse(line));
    if (event.type === "error") throw new Error(event.message);
    if (event.type === "progress") onProgress(event.message);
    if (event.type === "done") done = true;
  };
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      pending += decoder.decode(chunk.value, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) consume(line);
    }
    pending += decoder.decode();
    if (pending) consume(pending);
    if (!done)
      throw new Error(
        "Connection ended before completion. Check the filed conversation; do not automatically repeat analysis.",
      );
  } finally {
    reader.releaseLock();
  }
}
