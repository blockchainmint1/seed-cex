# Seeds — "My orders" highlight in the order book

**Latest commit: `120b140` — "Light up a member's own orders in the order book"**
(stands on `1072809`, the version the auditor last cleared)

Requested by Mark (via Bobby, Dec 4 2026): give members a button that highlights
their own orders in the order book so they know where to look.

## What changed

| File | Change |
|---|---|
| `src/lib/order-book-mine.ts` | New pure helpers: `priceKey`, `ownBookMarkers`, `rowsNeeded`, `missingLevels`. |
| `src/lib/order-book-mine.test.ts` | 8 tests / 25 assertions for those helpers. |
| `src/components/trade/TradeTerminal.tsx` | "my orders (N)" toggle in the Order book header, highlighted rows, "find" jump per open order, off-book note. |
| `src/styles.css` | `.book-mine` glow: 4 flashes then a steady ring + tint; disabled under `prefers-reduced-motion`. |
| `roadmap.md` | Section recorded. |

## Behavior

- The toggle appears only for a signed-in member with at least one open or
  partially filled **limit** order on the market being viewed.
- Rows whose price holds one of the member's resting orders get a ring + tint
  and a `you` tag; the toggle flashes them four times, then leaves a steady
  highlight.
- While lit, the book widens (up to the server's 50-level cap) so none of the
  member's orders sit off-screen, and the first lit row is scrolled into view.
- Each open limit order in "Your orders" gets a `find` button that lights the
  book and jumps to that exact price.
- When an order's price is not in the book at all, or the order is a market
  order, the panel says so plainly instead of showing nothing.
- Nothing about prices, matching, approvals, settlement or balances changed.
  The book itself is the same public data; only its presentation changed.

## Verification

- `bun test src/lib/order-book-mine.test.ts` — 8 pass, 0 fail.
- Preview build OK (`/tmp/observability/build-errors.log`).
- Live check at `http://localhost:8080/trade/tsd-txc` with a throwaway test
  account and **example orders injected into the browser only** (no database
  rows, no orders placed, no coins moved):
  - header showed `my orders (3)`; clicking it lit exactly the two book rows at
    the member's sell and buy prices, each tagged `you`;
  - the book widened from 24 to 33 rows so a deep order became visible;
  - note read `1 of your order is outside the prices this book shows. Market
    order never rests on the book.`;
  - `hide mine` removed every highlight; `find` scrolled the deep order to the
    middle of the viewport;
  - computed style confirmed `book-mine-flash`, 4 iterations, settling to a
    14% tint + 45% inset ring;
  - phone viewport (390×844): no horizontal overflow, button on one line.

## Not verified / notes for the auditor

- The preview shares the real market and real member data, so the check used
  browser-side example orders; a signed-in member's own real orders were never
  exercised, and no live order was placed or cancelled.
- No publication performed. Independent review requested before publishing.
