export type NewsPath =
  | "/news/trading-competition"
  | "/news/coinmarketcap-integration"
  | "/news/voltrade-50k-competition";

export type NewsSection = {
  title: string;
  paragraphs?: readonly string[];
  bullets?: readonly string[];
};

export type NewsPost = {
  slug: string;
  path: NewsPath;
  category: string;
  title: string;
  summary: string;
  status: string;
  dateLabel: string;
  dateTime?: string;
  published: string;
  sections: readonly NewsSection[];
  cta?: { label: string; to: "/markets" | "/api" };
};

export const tradingCompetitionNews: NewsPost = {
  slug: "trading-competition",
  path: "/news/trading-competition",
  category: "Trading competition",
  title: "Seeds trading competition goes live December 31",
  summary:
    "The first Seeds trading competition is scheduled for December 31, 2026. We’ll publish the rules, eligible markets, scoring and any prizes before entries open.",
  status: "Scheduled",
  dateLabel: "December 31, 2026",
  dateTime: "2026-12-31",
  published: "December 16, 2026",
  sections: [
    {
      title: "Save the date",
      paragraphs: [
        "The first Seeds trading competition is scheduled to go live on December 31, 2026 — one day before Seeds’ full launch on January 1, 2027.",
        "Seeds is built around trading from your own wallet. The final competition rules will explain exactly how entry, eligible activity and scoring work.",
      ],
    },
    {
      title: "What we’ll publish before entries open",
      bullets: [
        "Entry and eligibility rules",
        "Eligible markets and the competition period",
        "How rankings and winners are calculated",
        "Any prize amounts and how they are distributed",
      ],
    },
    {
      title: "Before trading",
      paragraphs: [
        "Seeds is currently in live beta. Trades use real funds and involve real risk. A competition is not a promise of profit, so only trade amounts you can afford to lose.",
      ],
    },
  ],
  cta: { label: "Explore live markets", to: "/markets" },
};

export const coinMarketCapNews: NewsPost = {
  slug: "coinmarketcap-integration",
  path: "/news/coinmarketcap-integration",
  category: "Market data",
  title: "CoinMarketCap integration is coming soon",
  summary:
    "Seeds is preparing its public market-data connection for CoinMarketCap. We’ll announce the listing when CoinMarketCap activates it.",
  status: "Coming soon",
  dateLabel: "Activation date to be confirmed",
  published: "December 16, 2026",
  sections: [
    {
      title: "What we’re preparing",
      paragraphs: [
        "The connection gives CoinMarketCap a standard way to read Seeds’ markets, order books and recent trades. It is intended to make Seeds activity easier to find alongside other exchanges.",
        "Our developer documentation describes the public market-data feed and the addresses CoinMarketCap can read.",
      ],
    },
    {
      title: "What “coming soon” means",
      paragraphs: [
        "CoinMarketCap still needs to complete its side of the integration. This announcement does not mean Seeds is listed yet, and no activation date has been confirmed.",
        "We’ll update this announcement when the integration is active.",
      ],
    },
  ],
  cta: { label: "View the Seeds API", to: "/api" },
};

export const volTradeNews: NewsPost = {
  slug: "voltrade-50k-competition",
  path: "/news/voltrade-50k-competition",
  category: "VolTrade",
  title: "VolTrade 50K competition launches January 4",
  summary:
    "The VolTrade 50K competition is scheduled to launch on January 4, 2027. Details about entry, scoring, timing and rewards will follow.",
  status: "Scheduled",
  dateLabel: "January 4, 2027",
  dateTime: "2027-01-04",
  published: "December 16, 2026",
  sections: [
    {
      title: "Launching January 4",
      paragraphs: [
        "VolTrade’s 50K competition is scheduled to launch on January 4, 2027. Save the date; the full competition details are not published yet.",
        "We’ll add the official rules and entry link here when they are available.",
      ],
    },
    {
      title: "Details still to come",
      bullets: [
        "Who can enter and how to register",
        "Which trades or markets qualify",
        "The competition schedule and scoring",
        "The confirmed reward structure and how rewards are distributed",
      ],
    },
  ],
};

export const NEWS_POSTS: readonly NewsPost[] = [
  tradingCompetitionNews,
  coinMarketCapNews,
  volTradeNews,
];
