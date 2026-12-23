/**
 * Which service answers Seeds' AI requests, and how its replies are read (pure, tested).
 * With LOVABLE_API_KEY set, requests go through the Lovable AI gateway as before. Without it,
 * each request goes straight to the model's own maker with that maker's key, in the same
 * request and reply shapes the gateway passes through.
 */
export type AiProvider = "openai" | "google";

export const PROVIDER_KEY_NAME: Record<AiProvider, string> = { openai: "OPENAI_API_KEY", google: "GEMINI_API_KEY" };

/** "openai/gpt-x" → the maker and the name that maker knows the model by. Unknown makers are refused. */
export function providerModel(model: string): { provider: AiProvider; model: string } {
  const slash = model.indexOf("/");
  const provider = model.slice(0, slash);
  const name = model.slice(slash + 1);
  if (slash < 1 || !name || (provider !== "openai" && provider !== "google")) throw new Error(`No direct AI provider for model "${model}".`);
  return { provider, model: name };
}

/** Text of a finished Responses reply (message items only). */
export function responseText(res: { output?: ReadonlyArray<{ type: string; content?: ReadonlyArray<{ type: string; text?: string }> }> | null }): string {
  return (res.output ?? [])
    .flatMap((item) => (item.type === "message" ? (item.content ?? []) : []))
    .map((c) => (c.type === "output_text" ? (c.text ?? "") : ""))
    .join("")
    .trim();
}

/**
 * Splits a server-sent-events body into its JSON events as text arrives.
 * `push` returns the events completed by this piece; a half-received event waits for the next piece.
 */
export function sseReader(): { push: (text: string) => unknown[] } {
  let buffer = "";
  return {
    push(text) {
      buffer += text.replace(/\r\n/g, "\n");
      const events: unknown[] = [];
      for (let end = buffer.indexOf("\n\n"); end !== -1; end = buffer.indexOf("\n\n")) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
        if (!data || data === "[DONE]") continue;
        events.push(JSON.parse(data));
      }
      return events;
    },
  };
}
