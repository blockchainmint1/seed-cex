import { describe, expect, test } from "bun:test";
import { AGENDA, CLASS_MINUTES, dayMinutes } from "./ignite-agenda";
describe("agenda", () => {
  test("each day fits 90 minutes", () => { for (const d of AGENDA) expect(dayMinutes(d)).toBe(CLASS_MINUTES); });
  test("every taught module has 3 questions with 4 options and a valid answer", () => {
    for (const d of AGENDA) for (const m of d.modules) {
      if (m.title.startsWith("Final review")) continue;
      expect(m.quiz.length).toBe(3);
      for (const q of m.quiz) { expect(q.options.length).toBe(4); expect(q.answer).toBeLessThan(4); }
    }
  });
});
