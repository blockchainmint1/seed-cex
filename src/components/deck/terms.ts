// Confirmed commercial terms from the owner-supplied Seeds admin plan.
export const terms = {
  tradingFeePercent: 0,
  launchDate: "2026-11-30",
  classDepositUsd: 400,
  classDepositIsRevenue: false,
  sparkClassUsd: 99,
  coldStorageCoinUsd: 0,
  p2pSellerMayChargeFee: true,
  launchProtocols: ["THORChain", "Maya Protocol"],
  recoveryTimelockHours: null,
  lockedBalanceStatus: "in testing",
  approvalModeStatus: "being built",
  instantAccessHasPocketCustody: true,
  listingPolicy: {
    refundIfDeclinedPercent: 100,
    marketMakerAllocationRequired: false,
    minimumVolumeRequired: false,
    excludedTrading: ["high-frequency trading", "perpetuals", "options", "margin"],
  },
  competitions: {
    status: "proposed",
    tradingMode: "live order book",
    scoring: "percentage ROI",
  },
  listings: [
    { name: "Sapling", priceUsd: 10000, markets: 1, spotlightDays: 0, contests: 0, label: "Get your coin trading", highlights: ["1 market against TSD", "P2P desk + AI basket builder", "Safety check + wallet setup", "Listing announcement + 14-day New badge", "Public price feed + wallet updates"] },
    { name: "Grove", priceUsd: 25000, markets: 2, spotlightDays: 14, contests: 1, label: "Bring your community", highlights: ["Everything in Sapling", "2nd market against TXC or USDC", "14-day homepage spotlight", "Community buying guide + live AMA", "1 trading contest after launch"] },
    { name: "Forest", priceUsd: 50000, markets: 3, spotlightDays: 30, contests: 3, label: "Full launch", highlights: ["Everything in Grove · up to 3 markets", "30-day spotlight + launch-week pop-up", "To the Moon class feature", "Priority setup + named team contact", "3 monthly reports + 3 monthly contests"] },
  ],
} as const;