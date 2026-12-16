import { createFileRoute } from "@tanstack/react-router";

const SIGNED_PARAMS = [
  { name: "timestamp", in: "query", required: true, schema: { type: "integer" }, description: "Unix ms" },
  { name: "recvWindow", in: "query", required: false, schema: { type: "integer", default: 5000, maximum: 60000 } },
  { name: "signature", in: "query", required: true, schema: { type: "string" }, description: "hex HMAC-SHA256" },
];

const symbolParam = {
  name: "symbol",
  in: "query",
  schema: { type: "string", example: "TXCTSD" },
};

function spec(origin: string) {
  return {
    openapi: "3.0.3",
    info: {
      title: "Seeds Exchange API",
      version: "1.0.0",
      description:
        "Binance-style REST API for the Seeds exchange. Public market data needs no key; signed endpoints use HMAC-SHA256 with the X-SEEDS-APIKEY header. API keys can read and trade but can never withdraw. Human-readable docs: /api",
    },
    externalDocs: { description: "Seeds API docs", url: `${origin}/api` },
    servers: [{ url: origin }],
    components: {
      securitySchemes: {
        SeedsApiKey: { type: "apiKey", in: "header", name: "X-SEEDS-APIKEY" },
      },
    },
    paths: {
      "/api/public/v1/ping": { get: { summary: "Connectivity test", responses: { 200: { description: "OK" } } } },
      "/api/public/v1/time": { get: { summary: "Server time", responses: { 200: { description: "serverTime" } } } },
      "/api/public/v1/exchangeInfo": {
        get: { summary: "Symbols, filters, rate limits", responses: { 200: { description: "OK" } } },
      },
      "/api/public/v1/depth": {
        get: {
          summary: "Order book",
          parameters: [{ ...symbolParam, required: true }, { name: "limit", in: "query", schema: { type: "integer", default: 100 } }],
          responses: { 200: { description: "OK" } },
        },
      },
      "/api/public/v1/trades": {
        get: {
          summary: "Recent trades",
          parameters: [{ ...symbolParam, required: true }, { name: "limit", in: "query", schema: { type: "integer", default: 500 } }],
          responses: { 200: { description: "OK" } },
        },
      },
      "/api/public/v1/klines": {
        get: {
          summary: "OHLCV candles",
          parameters: [
            { ...symbolParam, required: true },
            { name: "interval", in: "query", schema: { type: "string", default: "1m" } },
            { name: "limit", in: "query", schema: { type: "integer", default: 500 } },
          ],
          responses: { 200: { description: "Array of [openTime,open,high,low,close,volume,closeTime,quoteVolume,trades]" } },
        },
      },
      "/api/public/v1/ticker/24hr": {
        get: { summary: "24h ticker (all symbols when symbol omitted)", parameters: [symbolParam], responses: { 200: { description: "OK" } } },
      },
      "/api/public/v1/ticker/price": {
        get: { summary: "Last price", parameters: [symbolParam], responses: { 200: { description: "OK" } } },
      },
      "/api/public/v1/stream": {
        get: {
          summary: "SSE market stream (ticker, depth, trade)",
          parameters: [
            { ...symbolParam, required: true },
            { name: "streams", in: "query", schema: { type: "string", default: "ticker,depth,trade" } },
          ],
          responses: { 200: { description: "text/event-stream" } },
        },
      },
      "/api/public/v1/p2p/info": {
        get: { summary: "P2P marketplace: coins, payment methods, limits and the buy-link format for outside apps", responses: { 200: { description: "OK" }, 429: { description: "Too many requests" } } },
      },
      "/api/public/v1/p2p/offers": {
        get: {
          summary: "P2P marketplace ads, as shown on /p2p. Read-only; no member balance, contact or address. Docs: /api#p2p",
          parameters: [
            { name: "asset", in: "query", schema: { type: "string", example: "TSD" } },
            { name: "side", in: "query", schema: { type: "string", enum: ["sell", "buy"], default: "sell" } },
            { name: "method", in: "query", description: "A payment method name, as shown in an ad", schema: { type: "string" } },
            { name: "amount", in: "query", description: "Dollars the buyer wants to spend", schema: { type: "number" } },
            { name: "online", in: "query", schema: { type: "boolean", default: false } },
            { name: "limit", in: "query", schema: { type: "integer", default: 200, maximum: 200 } },
            { name: "currency", in: "query", description: "USD only", schema: { type: "string" } },
            { name: "minScore", in: "query", description: "Seller score at least this (0-100)", schema: { type: "number" } },
            { name: "minSellerTrades", in: "query", description: "Seller finished trades at least this", schema: { type: "integer" } },
            { name: "minFeedbackPct", in: "query", description: "Positive feedback share at least this; leaves out sellers with no feedback", schema: { type: "number" } },
            { name: "minCompletionPct", in: "query", description: "Completed-trade share at least this", schema: { type: "number" } },
            { name: "maxReleaseMinutes", in: "query", description: "Average minutes from paid to released at most this; leaves out sellers with no finished trade", schema: { type: "number" } },
            { name: "maxResponseMinutes", in: "query", description: "Average minutes to first answer at most this", schema: { type: "number" } },
            { name: "maxFeePct", in: "query", description: "Seller fee percent at most this", schema: { type: "number" } },
            { name: "maxPrice", in: "query", description: "Price per coin at most this", schema: { type: "number" } },
            { name: "newBuyers", in: "query", description: "true = open to first-time traders, false = experience required", schema: { type: "boolean" } },
            { name: "buyerTrades", in: "query", description: "The buyer's own finished Seeds trades; keeps ads that buyer may open", schema: { type: "integer" } },
          ],
          responses: { 200: { description: "{ offers: [...] }" }, 400: { description: "Unknown filter value" }, 429: { description: "Too many requests" }, 503: { description: "List unavailable" } },
        },
      },
      "/api/public/v1/account": {
        get: {
          summary: "Account: linked HME Wallet trading pocket, addresses and live trading authorizations",
          security: [{ SeedsApiKey: [] }],
          parameters: SIGNED_PARAMS,
          responses: { 200: { description: "OK" } },
        },
      },
      "/api/public/v1/openOrders": {
        get: { summary: "Open orders", security: [{ SeedsApiKey: [] }], parameters: [symbolParam, ...SIGNED_PARAMS], responses: { 200: { description: "OK" } } },
      },
      "/api/public/v1/allOrders": {
        get: { summary: "Order history", security: [{ SeedsApiKey: [] }], parameters: [symbolParam, ...SIGNED_PARAMS], responses: { 200: { description: "OK" } } },
      },
      "/api/public/v1/myTrades": {
        get: { summary: "Trade history with on-chain settlement legs", security: [{ SeedsApiKey: [] }], parameters: [symbolParam, ...SIGNED_PARAMS], responses: { 200: { description: "OK" } } },
      },
      "/api/public/v1/order": {
        get: {
          summary: "Query order",
          security: [{ SeedsApiKey: [] }],
          parameters: [{ name: "orderId", in: "query", required: true, schema: { type: "string" } }, ...SIGNED_PARAMS],
          responses: { 200: { description: "OK" } },
        },
        post: {
          summary: "New LIMIT (GTC) or MARKET order (matches immediately; MARKET fills within maxSlippagePct of the best price and cancels the rest; settlement depends on the account, see /api#status)",
          security: [{ SeedsApiKey: [] }],
          parameters: [
            { ...symbolParam, required: true },
            { name: "side", in: "query", required: true, schema: { type: "string", enum: ["BUY", "SELL"] } },
            { name: "type", in: "query", schema: { type: "string", enum: ["LIMIT", "MARKET"], default: "LIMIT" } },
            { name: "timeInForce", in: "query", description: "LIMIT only", schema: { type: "string", enum: ["GTC"], default: "GTC" } },
            { name: "price", in: "query", description: "Required for LIMIT; not allowed for MARKET", schema: { type: "number" } },
            { name: "maxSlippagePct", in: "query", description: "MARKET only: worst fill vs best price, percent (default 2, max 10)", schema: { type: "number", default: 2, maximum: 10 } },
            { name: "quantity", in: "query", required: true, schema: { type: "number" } },
            ...SIGNED_PARAMS,
          ],
          responses: { 200: { description: "OK" } },
        },
        delete: {
          summary: "Cancel order",
          security: [{ SeedsApiKey: [] }],
          parameters: [{ name: "orderId", in: "query", required: true, schema: { type: "string" } }, ...SIGNED_PARAMS],
          responses: { 200: { description: "OK" } },
        },
      },
    },
  };
}

export const Route = createFileRoute("/api/public/v1/openapi.json")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => (await import("@/lib/api/v1.server")).apiPreflight(),
      GET: async ({ request }) => {
        const { publicJson } = await import("@/lib/api/v1.server");
        return publicJson(spec(new URL(request.url).origin), 300);
      },
    },
  },
});
