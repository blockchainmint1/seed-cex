import { expect, mock, test } from "bun:test";

const own = { id: "own", user_id: "member", side: "sell", price: 0.05, amount: 1, filled: 0, status: "open", created_at: "2026-01-01" };
const other = { ...own, id: "other", user_id: "other-member", created_at: "2026-01-02" };
const rows = Array.from({ length: 25 }, () => own);

mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      let excluded = false;
      return {
        select() { return this; },
        eq() { return this; },
        in() { return this; },
        neq(field: string, value: string) {
          if (field === "user_id" && value === "member") excluded = true;
          return this;
        },
        lte() { return this; },
        gte() { return this; },
        order() { return this; },
        limit(n: number) {
          const eligible = excluded ? [...rows, other].filter((r) => r.user_id !== "member") : [...rows, other];
          return Promise.resolve({ data: eligible.slice(0, n), error: null });
        },
      };
    },
  },
}));

test("approval and matching see other offers even when 25 own orders sort first", async () => {
  const { opposingBook } = await import("./order-book.server");
  const book = await opposingBook("member", "TSD_TXC", "sell", "buy", null);
  expect(book.map((r) => r.id)).toEqual(["other"]);
});
