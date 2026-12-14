/**
 * Published order-entry constraints and the matching engine's fill floor.
 * Pure and client-safe: the API, order tap and matcher must use the same values.
 */
export type OrderFilters = {
  tickSize: string;
  stepSize: string;
  minQty: string;
  maxQty: string;
  minPrice: string;
  maxPrice: string;
  minNotional: string;
};

export function filtersForQuote(quote: string): OrderFilters {
  const quoteStable = quote === "USDC" || quote === "USDT" || quote === "TSD";
  return {
    tickSize: quoteStable ? "0.00000100" : "0.00000001",
    stepSize: "0.00000001",
    minQty: "0.00010000",
    maxQty: "100000000.00000000",
    minPrice: "0.00000001",
    maxPrice: "1000000.00000000",
    minNotional: quoteStable ? "1.00000000" : "0.00100000",
  };
}

export function quantityProblem(f: OrderFilters, qty: number): string | null {
  if (!Number.isFinite(qty) || qty <= 0) return "Invalid quantity";
  if (qty < Number(f.minQty)) return `Quantity below LOT_SIZE minQty ${f.minQty}`;
  if (qty > Number(f.maxQty)) return `Quantity above LOT_SIZE maxQty ${f.maxQty}`;
  return null;
}

export function orderEntryProblem(f: OrderFilters, price: number, qty: number): string | null {
  if (!Number.isFinite(price) || price <= 0) return "Invalid price";
  const quantity = quantityProblem(f, qty);
  if (quantity) return quantity;
  if (price > Number(f.maxPrice)) return `Price above PRICE_FILTER maxPrice ${f.maxPrice}`;
  if (price * qty < Number(f.minNotional)) return `Notional below MIN_NOTIONAL ${f.minNotional}`;
  return null;
}

/** No trade or resting remainder may sit below the constraints published to members and bots. */
export function belowPublishedMinimum(f: OrderFilters, price: number, qty: number): boolean {
  return qty < Number(f.minQty) || price * qty < Number(f.minNotional);
}

/** A valid maker fill may still leave a tail that is too small ever to trade or rest. */
export function makerFillOutcome(f: OrderFilters, price: number, amount: number, filled: number) {
  const remainder = Math.max(0, amount - filled);
  if (remainder <= 1e-8) return { status: "filled" as const, remainder, belowMinimum: false };
  const belowMinimum = belowPublishedMinimum(f, price, remainder);
  return { status: belowMinimum ? "cancelled" as const : "partial" as const, remainder, belowMinimum };
}
