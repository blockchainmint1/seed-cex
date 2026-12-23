import { describe, expect, test } from "bun:test";
import { providerModel, responseText, sseReader } from "./ai-provider";

describe("direct AI provider", () => {
  test("a model names its maker", () => {
    expect(providerModel("openai/gpt-6.1-sol")).toEqual({ provider: "openai", model: "gpt-6.1-sol" });
    expect(providerModel("google/gemini-embedding-2")).toEqual({ provider: "google", model: "gemini-embedding-2" });
  });
  test("an unknown or missing maker is refused, never guessed", () => {
    expect(() => providerModel("gpt-6.1-sol")).toThrow();
    expect(() => providerModel("other/model")).toThrow();
    expect(() => providerModel("openai/")).toThrow();
  });
  test("reply text comes from message items only", () => {
    expect(responseText({ output: [
      { type: "reasoning" },
      { type: "message", content: [{ type: "output_text", text: " Hello" }, { type: "refusal" }, { type: "output_text", text: " there " }] },
    ] })).toBe("Hello there");
    expect(responseText({ output: null })).toBe("");
  });
  test("events split across pieces are joined; the end marker and comments are skipped", () => {
    const r = sseReader();
    expect(r.push('event: a\ndata: {"type":"x","de')).toEqual([]);
    expect(r.push('lta":"hi"}\n\n: keep-alive\n\ndata: {"type":"y"}\r\n\r\ndata: [DONE]\n\n')).toEqual([{ type: "x", delta: "hi" }, { type: "y" }]);
  });
});
