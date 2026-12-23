/**
 * Seeds' AI requests. Server-only.
 * With LOVABLE_API_KEY set they go through the Lovable AI gateway. Without it they go straight to
 * the model's maker (OPENAI_API_KEY for openai/* models, GEMINI_API_KEY for google/* models), so
 * one build runs in both places. Rules in ai-provider.ts (tested).
 */
import { PROVIDER_KEY_NAME, providerModel, responseText, sseReader, type AiProvider } from "./ai-provider";

/** A failed AI request, in the few fields Seeds logs. Never carries the prompt or a key. */
export class AiError extends Error {
  constructor(readonly code: string, readonly httpStatus?: number) {
    super(`AI request failed (${code})`);
    this.name = "AiError";
  }
}

const viaGateway = () => Boolean(process.env["LOVABLE_API_KEY"]);

function providerKey(provider: AiProvider): string {
  const key = provider === "openai" ? process.env["OPENAI_API_KEY"] : process.env["GEMINI_API_KEY"];
  if (!key) {
    console.error(`[ai] ${PROVIDER_KEY_NAME[provider]} is not set on this deployment`);
    throw new AiError("not_configured");
  }
  return key;
}

const DIRECT_URL: Record<AiProvider, string> = {
  openai: "https://api.openai.com/v1",
  // Google's OpenAI-shaped endpoint: same request and reply fields as the gateway's /v1/embeddings.
  google: "https://generativelanguage.googleapis.com/v1beta/openai",
};

async function direct(path: string, payload: { model: string } & Record<string, unknown>): Promise<Response> {
  const { provider, model } = providerModel(payload.model);
  let res: Response;
  try {
    res = await fetch(`${DIRECT_URL[provider]}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${providerKey(provider)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, model }),
    });
  } catch (e) {
    if (e instanceof AiError) throw e;
    throw new AiError("network_error");
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new AiError(res.status === 401 || res.status === 403 ? "authentication_error" : res.status === 429 ? "rate_limited" : "provider_error", res.status);
  }
  return res;
}

/** Turns a gateway failure into an AiError; anything else is rethrown untouched. */
async function gatewayFailure(e: unknown): Promise<never> {
  const { GatewayError } = await import("@lovable.dev/ai-gateway");
  if (e instanceof GatewayError) throw new AiError(e.code, e.httpStatus);
  throw e;
}

export type AiTextRequest = {
  model: "openai/gpt-6.1-sol";
  instructions: string;
  input: string;
  max_output_tokens: number;
  reasoning: { effort: "low" };
};

/** One written answer. Empty string when the model sent no text. */
export async function aiText(req: AiTextRequest): Promise<string> {
  if (viaGateway()) {
    const { generateResponse } = await import("@lovable.dev/ai-gateway");
    return responseText(await generateResponse(req).catch(gatewayFailure));
  }
  const res = await direct("/responses", { ...req, store: false });
  return responseText((await res.json()) as Parameters<typeof responseText>[0]);
}

export type AiJsonStreamRequest = {
  model: "openai/gpt-6.1-sol";
  instructions: string;
  input: Array<{ role: "user"; content: string }>;
  text: { format: { type: "json_schema"; name: string; strict: true; schema: Record<string, unknown> } };
};
export type AiStreamEvent = { type: string; delta?: string };

/** A structured answer as it is written: yields the provider's own stream events. Never restarted by itself. */
export async function* aiJsonStream(req: AiJsonStreamRequest): AsyncGenerator<AiStreamEvent> {
  if (viaGateway()) {
    const { streamResponse } = await import("@lovable.dev/ai-gateway");
    const stream = await streamResponse(req).catch(gatewayFailure);
    try {
      for await (const event of stream) yield event as AiStreamEvent;
    } catch (e) {
      await gatewayFailure(e);
    }
    return;
  }
  const res = await direct("/responses", { ...req, store: false, stream: true });
  if (!res.body) throw new AiError("provider_error", res.status);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const sse = sseReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const events = sse.push(done ? decoder.decode() : decoder.decode(value, { stream: true }));
      for (const event of events) yield event as AiStreamEvent;
      if (done) return;
    }
  } catch (e) {
    if (e instanceof AiError) throw e;
    throw new AiError("stream_error");
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export type AiEmbeddings = { data: Array<{ index: number; embedding: number[] | string }> };

/** Search vectors for one text or a batch. */
export async function aiEmbeddings(req: { model: "google/gemini-embedding-2"; input: string | string[] }): Promise<AiEmbeddings> {
  if (viaGateway()) {
    const { generateEmbeddings } = await import("@lovable.dev/ai-gateway");
    return (await generateEmbeddings(req).catch(gatewayFailure)) as AiEmbeddings;
  }
  const res = await direct("/embeddings", req);
  return (await res.json()) as AiEmbeddings;
}
