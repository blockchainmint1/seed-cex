import { describe, it, expect } from "bun:test";
import {
  brainUpload,
  validateAnalysis,
  splitBrainText,
  validBrainText,
  embeddingVector,
} from "./brain";
const item = {
  kind: "task",
  title: "Review proposal",
  detail: "Gaige sends Bobby the proposal first.",
  owner: "Gaige",
  priority: "high",
  evidence: "I am sending the proposal to you first.",
  source_ref: "invented",
};
const analysis = {
  title: "Partner meeting",
  meeting_date: "Dec 12",
  participants: ["Bobby", "Gaige"],
  summary: "Review the proposal before sending.",
  items: [item],
};
describe("Conversation cabinet rules", () => {
  it("accepts the attached Markdown format and refuses executable formats", () => {
    expect(
      brainUpload.safeParse({
        filename: "meeting.md",
        title: "Meeting",
        text: "A sufficiently detailed conversation.",
      }).success,
    ).toBe(true);
    expect(
      brainUpload.safeParse({
        filename: "meeting.html",
        title: "Meeting",
        text: "A sufficiently detailed conversation.",
      }).success,
    ).toBe(false);
  });
  it("refuses binary text and oversized uploads", () => {
    expect(() => validBrainText("a\0b")).toThrow();
    expect(() => validBrainText("a".repeat(600001))).toThrow();
  });
  it("requires real source evidence and derives the timestamp rather than trusting AI", () => {
    expect(
      validateAnalysis(analysis, "### **00:17:40**\nGaige: I am sending the proposal to you first.")
        .items[0]?.source_ref,
    ).toBe("00:17:40");
    expect(() => validateAnalysis(analysis, "Nothing about proposals was said.")).toThrow();
  });
  it("rejects unrecognized categories rather than executing instructions", () => {
    expect(() =>
      validateAnalysis(
        { ...analysis, items: [{ ...item, kind: "execute_payment" }] },
        item.evidence,
      ),
    ).toThrow();
  });
  it("does not turn suggestions into completed work or allow extra output fields to grant powers", () => {
    const result = validateAnalysis(
      { ...analysis, items: [{ ...item, status: "done", execute: true }] },
      item.evidence,
    );
    expect("status" in result.items[0]!).toBe(false);
    expect("execute" in result.items[0]!).toBe(false);
  });
  it("indexes all text without dropping the end of long conversations", () => {
    const text = "abc".repeat(4000) + "FINAL FOLLOW-UP";
    expect(splitBrainText(text).join("")).toBe(text);
  });
  it("preserves the native embedding dimension", () => {
    expect(embeddingVector(Array(3072).fill(0.01)).length).toBe(3072);
    expect(() => embeddingVector(Array(768).fill(0))).toThrow();
    expect(() => embeddingVector("base64")).toThrow();
  });
});

describe("brain upload file types", () => {
  it("accepts PDF, Markdown and text files only", () => {
    const base = { title: "Meeting", text: "x".repeat(40) };
    for (const f of ["a.pdf", "a.md", "a.txt"])
      expect(brainUpload.safeParse({ ...base, filename: f }).success).toBe(true);
    expect(brainUpload.safeParse({ ...base, filename: "a.docx" }).success).toBe(false);
  });
});
