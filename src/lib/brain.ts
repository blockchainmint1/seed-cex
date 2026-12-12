import { z } from "zod";

export const MAX_BRAIN_BYTES = 600_000;
export const MAX_BRAIN_CHARS = 150_000;
export const MAX_BRAIN_PDF_BYTES = 15_000_000;
export const brainUpload = z.object({
  filename: z
    .string()
    .min(1)
    .max(180)
    .regex(/\.(md|txt|pdf)$/i, "Use a PDF, Markdown or text file."),
  title: z.string().trim().min(1).max(150),
  text: z.string().min(20).max(MAX_BRAIN_CHARS),
});
export const itemSchema = z.object({
  kind: z.enum(["task", "idea", "improvement", "decision", "question", "risk"]),
  title: z.string().min(1).max(180),
  detail: z.string().min(1).max(2400),
  owner: z.string().min(1).max(100),
  priority: z.enum(["high", "normal", "low"]),
  evidence: z.string().min(10).max(900),
  source_ref: z.string().max(100),
});
export const analysisSchema = z.object({
  title: z.string().min(1).max(150),
  meeting_date: z.string().max(80),
  participants: z.array(z.string().max(100)).max(20),
  summary: z.string().min(1).max(4000),
  items: z.array(itemSchema).min(1).max(60),
});
export type BrainAnalysis = z.infer<typeof analysisSchema>;
export const analysisJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "meeting_date", "participants", "summary", "items"],
  properties: {
    title: { type: "string" },
    meeting_date: { type: "string" },
    participants: { type: "array", items: { type: "string" } },
    summary: { type: "string" },
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "title", "detail", "owner", "priority", "evidence", "source_ref"],
        properties: {
          kind: {
            type: "string",
            enum: ["task", "idea", "improvement", "decision", "question", "risk"],
          },
          title: { type: "string" },
          detail: { type: "string" },
          owner: { type: "string" },
          priority: { type: "string", enum: ["high", "normal", "low"] },
          evidence: { type: "string" },
          source_ref: { type: "string" },
        },
      },
    },
  },
};
const normalize = (s: string) =>
  s.replace(/\*\*/g, "").replace(/\\/g, "").replace(/\s+/g, " ").trim();
export function validateAnalysis(value: unknown, source: string): BrainAnalysis {
  const analysis = analysisSchema.parse(value);
  const normalized = normalize(source);
  for (const item of analysis.items) {
    if (!normalized.includes(normalize(item.evidence)))
      throw new Error("A source quote could not be verified. Original file preserved for review.");
    // Anchor is derived from the actual quote location, never trusted from the model.
    const index = source.indexOf(item.evidence);
    const headings =
      index >= 0 ? [...source.slice(0, index).matchAll(/^###\s+\*\*(\d{2}:\d{2}:\d{2})/gm)] : [];
    item.source_ref = headings.at(-1)?.[1] ?? "Source notes";
  }
  return analysis;
}
export function splitBrainText(text: string, size = 3500): string[] {
  const chunks: string[] = [];
  for (let offset = 0; offset < text.length; offset += size)
    chunks.push(text.slice(offset, offset + size));
  return chunks;
}
export function validBrainText(text: string): void {
  if (text.includes("\0") || new TextEncoder().encode(text).length > MAX_BRAIN_BYTES)
    throw new Error("Use a UTF-8 text file under 600 KB.");
}
export function embeddingVector(value: number[] | string): number[] {
  if (!Array.isArray(value) || value.length !== 3072 || !value.every(Number.isFinite))
    throw new Error("Search index returned an invalid vector.");
  return value;
}
