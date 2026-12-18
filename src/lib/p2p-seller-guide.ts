/**
 * The P2P seller program and the payment-methods training, told once (pure data, client-safe, tested).
 * /p2p/sell and /p2p/payments read this file. Prices come from billing/plans.ts; statements about a payment
 * provider come only from the source linked beside them, read on PAY_REVIEWED. Anything not read is marked
 * "not checked" instead of guessed. No earnings promise anywhere: the example is arithmetic, not a forecast.
 */
import { P2P_LISTING_PLAN, YEARLY_MONTHS, planById, planPrice } from "./billing/plans";
import { P2P_FACTS, type GuidePoint } from "./p2p-guide";

const PRO = planById(P2P_LISTING_PLAN)!;
export const SELLER_FACTS = {
  planName: `Seeds ${PRO.name}`,
  monthlyUsd: PRO.monthlyUsd,
  yearlyUsd: planPrice(P2P_LISTING_PLAN, "year"),
  yearlyMonths: YEARLY_MONTHS,
  seedsFeePct: 0,
  sellerFeeMaxPct: P2P_FACTS.sellerFeeMaxPct,
} as const;

/** Dollars of sales in a month whose margin equals the plan price. Arithmetic only. */
export const salesToCoverPlan = (marginPct: number) => Math.ceil(SELLER_FACTS.monthlyUsd / (marginPct / 100));
export const SELL_EXAMPLE_MARGINS = [2, 3, 5] as const;

export const SELL_TAGLINE = "Run your own crypto desk on Seeds.";
export const SELL_PROMISE =
  `Post your own buy and sell offers, set your own price, and get paid directly by your customers. Seeds takes ${SELLER_FACTS.seedsFeePct}% of your trades and never holds your coins or your dollars. Posting offers is part of ${SELLER_FACTS.planName}.`;

export const SELL_HEADLINE_FACTS: { value: string; label: string }[] = [
  { value: `$${SELLER_FACTS.monthlyUsd}`, label: `a month for ${SELLER_FACTS.planName}, the plan that lets you post offers` },
  { value: `${SELLER_FACTS.seedsFeePct}%`, label: "of each trade goes to Seeds. Your price and your fee are yours" },
  { value: String(P2P_FACTS.coins), label: "coins you can buy and sell" },
  { value: String(SELLER_FACTS.yearlyMonths), label: "months when you pay for 12 up front" },
];

export const SELL_EARN: GuidePoint[] = [
  { title: "Your price", body: "Sell above the market price and buy below it. You choose a fixed price, or follow the market and set how far above or below it you sit. The difference is yours." },
  { title: "Your fee", body: `You can add your own fee to an offer, from 0% up to ${SELLER_FACTS.sellerFeeMaxPct}%. Buyers see it before they open a trade, so they always know the total.` },
  { title: "Both sides of the market", body: "Post buy offers as well as sell offers. Members who want dollars come to your buy offer; members who want coins come to your sell offer." },
  { title: "Customers from other apps", body: "Shops and apps can show Seeds offers to their own customers through the public offer feed. An offer you post once can be found in more than one place." },
];

export const SELL_STEPS: GuidePoint[] = [
  { title: "Sign in and link your wallet", body: "Your coins stay in your own trading pocket. Seeds checks the pocket on the blockchain; it never takes custody." },
  { title: `Join ${SELLER_FACTS.planName}`, body: `Open Account → Billing and pay $${SELLER_FACTS.monthlyUsd} for a month, or $${SELLER_FACTS.yearlyUsd.toLocaleString("en-US")} for ${SELLER_FACTS.yearlyMonths} months. Seeds never charges you automatically; you get reminders before it runs out.` },
  { title: "Create your trader profile", body: "Pick the name buyers will see, your country, languages and trading hours. Add an optional public postal code so local cash buyers can find your region." },
  { title: "Put coins in your pocket", body: "A sell offer only shows while your pocket really holds the coins. Buyers see \"funds verified\", never your balance." },
  { title: "Post your offer", body: `Choose the coin, price, your fee, the smallest and largest trade, how you accept payment, and how long a buyer has to pay (${P2P_FACTS.payWindowMin} to ${P2P_FACTS.payWindowMax} minutes).` },
  { title: "Trade", body: "The buyer pays you directly. Check the money is in your own account, then approve the release. Switch on one-tap approval in your P2P desk and a Tap to Approve button arrives in Telegram when the buyer marks it paid, with no sign-in needed. The coins go from your pocket to theirs. You can reply to that message with a screenshot of the payment to keep it on the trade record." },
];

export const SELL_TOOLS: GuidePoint[] = [
  { title: "Follow the market", body: "Tie your price to the live market with a percentage above or below, so you don't have to re-price all day." },
  { title: "Limits for new buyers", body: "Cap what a first-time buyer can spend with you, or require a number of finished trades before someone can open one." },
  { title: "Private payment details", body: "Your payment instructions are shown only to the buyer of an open trade, never on the public offer." },
  { title: "Auto-reply and Away", body: "Greet every buyer with your own first message. Set yourself to Away and your offers pause until you're back." },
  { title: "A public track record", body: "Your seller page shows finished trades, feedback and how fast you release. A good record is what brings buyers back." },
  { title: "You approve every release", body: "Coins leave your pocket only when you approve, with a Telegram tap, your Seeds PIN, or both." },
];

export const SELL_STRAIGHT_TALK: string[] = [
  `Posting offers needs ${SELLER_FACTS.planName}. If the plan runs out, your offers stay on for 3 more days and are then hidden until you renew. Trades already open still finish.`,
  "Buying from, or selling to, someone else's offer stays free on every plan.",
  "Seeds does not promise customers, sales or income. What you earn depends on your prices, your funds, your payment methods and how well you serve buyers.",
  "You carry the payment risk. If a buyer's payment is pulled back after you release, Seeds cannot return your coins. The payment training exists for this reason.",
  "Selling crypto regularly can make you a regulated business where you live. Read the legal section of the payment training before you start.",
];

/* ------------------------------ payment-methods training ------------------------------ */

export const PAY_REVIEWED = "December 17, 2026";
export type PayFit = "good" | "care" | "avoid" | "unchecked";
export const PAY_FIT_LABEL: Record<PayFit, string> = {
  good: "Good fit", care: "Use with care", avoid: "Not recommended", unchecked: "Not checked yet",
};
export type PaySource = { label: string; url: string };
export type PayMethod = { method: string; fit: PayFit; what: string; watch: string; sources: PaySource[] };

const SRC = {
  zelle: { label: "Zelle: Can I reverse a Zelle payment?", url: "https://www.zelle.com/faq/can-i-reverse-zeller-payment" },
  cashapp: { label: "Cash App Terms of Service", url: "https://cash.app/legal/us/en-us/tos" },
  paypalAup: { label: "PayPal Acceptable Use Policy", url: "https://www.paypal.com/us/legalhub/paypal/acceptableuse-full" },
  paypalCase: { label: "PayPal Community: a seller's account of selling Bitcoin through PayPal", url: "https://www.paypal-community.com/t5/About-Settings/Selling-Bitcoin-is-Against-PayPal-Policy/td-p/1215793" },
  wise: { label: "Wise: Understanding Wise's position on cryptocurrency", url: "https://wise.com/help/articles/2v3OMcg97Z7gObSifJbjsu/understanding-wises-position-on-cryptocurrency" },
  finality: { label: "LegalClarity: when a payment becomes irrevocable", url: "https://legalclarity.org/payment-finality-when-a-payment-becomes-irrevocable/" },
  fincen: { label: "FinCEN guidance FIN-2019-G001 (May 9, 2019)", url: "https://www.fincen.gov/system/files/2019-05/FinCEN%20Guidance%20CVC%20FINAL%20508.pdf" },
  exmon: { label: "EXMON: P2P payment methods by country", url: "https://exmon.pro/country/" },
  lidtm: { label: "LIDTM: P2P markets by country", url: "https://lidtm.com/p2p/" },
  eldorado: { label: "El Dorado: the problems of trading with Zelle and PayPal", url: "https://eldorado.io/en/blog/como-comerciar-zelle-paypal-el-dorado-p2p" },
} satisfies Record<string, PaySource>;

export const PAY_RULES: GuidePoint[] = [
  { title: "Your own eyes, your own account", body: "Release only after you open your own bank or payment app and see the money there. A screenshot, an email or a text saying \"payment sent\" is not money." },
  { title: "The name must match", body: "Accept payment only from an account in the buyer's own name. If someone else pays for them, send it back and cancel. Payments from third parties are the most common way sellers get pulled into a fraud case." },
  { title: "Know if the payment can come back", body: "Some payments are final within minutes. Others can be returned or disputed days or months later. Price, limit and wait according to the method." },
  { title: "Read the provider's rules first", body: "Many payment apps are for personal use only, and some forbid crypto sales outright. Breaking their rules can get your account closed with your money held. Use an account whose rules allow what you're doing." },
  { title: "Start small with strangers", body: "Use a low New buyer max until someone has a history with you, and raise it as trust builds." },
  { title: "Keep it in the trade chat", body: "Payment instructions, receipts and messages stay in the trade room. That record is what a jury and Seeds staff read if there is a dispute." },
  { title: "Keep records", body: "Save who paid you, how much, when and for what. You will want them for your taxes and if your bank asks questions." },
];

export const PAY_US: PayMethod[] = [
  {
    method: "Wire transfer", fit: "good",
    what: "A bank-to-bank payment that becomes final when your bank accepts it; the sender's chance to cancel usually closes within minutes.",
    watch: "Best for larger trades. Confirm it in your bank account, not from an email. Your bank may charge a fee to receive it, so build that into your price or minimum.",
    sources: [SRC.finality],
  },
  {
    method: "Cash in person", fit: "good",
    what: "Nothing to reverse once it is counted and in your hand.",
    watch: "Meet in a public place such as a bank lobby. Count the cash and check the bills before you release. Keep amounts sensible for your own safety.",
    sources: [],
  },
  {
    method: "Zelle", fit: "care",
    what: "Zelle says its payments move within minutes and cannot be reversed. It runs inside your bank account, so your bank's own account rules apply to what you receive.",
    watch: "Ask your bank whether your account type may receive payments for sales. Take payment only from the buyer's own name. Ignore \"Zelle pending\" emails and check your bank app.",
    sources: [SRC.zelle, SRC.eldorado],
  },
  {
    method: "Bank transfer (ACH)", fit: "care",
    what: "The ordinary bank transfer. It is slow and can still be returned after it first appears in your account.",
    watch: "Set a long payment window, wait until your bank shows the money as fully posted rather than pending, and keep limits low for buyers you don't know.",
    sources: [SRC.finality],
  },
  {
    method: "Cash App", fit: "care",
    what: "Cash App's terms say its person-to-person service is for personal, non-commercial payments. They add that eligible sole proprietors may receive payments for goods and services through its Earn in P2P feature, tagged as earnings.",
    watch: "Regular selling on a personal profile can break those terms. Read the terms for the account type you have. Confirm payment in the Activity tab, never from a screenshot.",
    sources: [SRC.cashapp],
  },
  {
    method: "Venmo", fit: "unchecked",
    what: "Venmo is a PayPal service with its own Acceptable Use Policy. We could not open that policy on the review date, so we can't tell you what it allows.",
    watch: "Read Venmo's rules before using it for regular selling. Payments made as purchases can be disputed by the buyer.",
    sources: [],
  },
  {
    method: "PayPal", fit: "avoid",
    what: "PayPal's Acceptable Use Policy restricts currency exchange. One seller reports PayPal told him that selling Bitcoin counted as running a currency exchange, and that he lost every dispute because crypto is not a physical item covered by Seller Protection.",
    watch: "A buyer can dispute long after you have released. We do not recommend PayPal for selling crypto.",
    sources: [SRC.paypalAup, SRC.paypalCase],
  },
  {
    method: "Wise", fit: "avoid",
    what: "Wise states that you cannot receive money from individuals as payment for selling Bitcoin or any other virtual currency, and that it may reject such payments or close the account. This applies to personal and business accounts.",
    watch: "Do not list Wise as a payment method for crypto sales.",
    sources: [SRC.wise],
  },
  {
    method: "Apple Cash, Western Union, Remitly, Revolut and others", fit: "unchecked",
    what: "We have not read these providers' current rules on receiving payment for crypto.",
    watch: "Before you list one, read its acceptable-use rules for the words crypto, virtual currency, currency exchange and business use.",
    sources: [],
  },
];

/** Local payment methods P2P marketplaces commonly list in each country. A listing elsewhere is not permission. */
export const PAY_WORLD: { region: string; rows: { country: string; methods: string }[] }[] = [
  { region: "Americas", rows: [
    { country: "Canada", methods: "Interac e-Transfer" },
    { country: "Mexico", methods: "SPEI" },
    { country: "Brazil", methods: "PIX" },
    { country: "Argentina", methods: "Mercado Pago, bank transfer (CBU/CVU)" },
    { country: "Colombia", methods: "Nequi, Bancolombia" },
    { country: "Peru", methods: "Yape, Plin" },
  ] },
  { region: "Europe", rows: [
    { country: "United Kingdom", methods: "Faster Payments" },
    { country: "Eurozone", methods: "SEPA, SEPA Instant" },
    { country: "Spain", methods: "Bizum" },
    { country: "Poland", methods: "BLIK" },
    { country: "Türkiye", methods: "Bank transfer (FAST), Papara" },
  ] },
  { region: "Asia & Pacific", rows: [
    { country: "India", methods: "UPI, IMPS" },
    { country: "Pakistan", methods: "Easypaisa, JazzCash" },
    { country: "Philippines", methods: "GCash, Maya" },
    { country: "Indonesia", methods: "Bank transfer, DANA, OVO" },
    { country: "Thailand", methods: "PromptPay" },
    { country: "Vietnam", methods: "Bank transfer, MoMo" },
    { country: "Australia", methods: "PayID, Osko" },
  ] },
  { region: "Africa & Middle East", rows: [
    { country: "Nigeria", methods: "Bank transfer" },
    { country: "Kenya", methods: "M-Pesa" },
    { country: "South Africa", methods: "Bank transfer (EFT)" },
    { country: "United Arab Emirates", methods: "Bank transfer" },
  ] },
];
export const PAY_WORLD_SOURCES: PaySource[] = [SRC.exmon, SRC.lidtm];
export const PAY_WORLD_NOTES: string[] = [
  "This table shows what other P2P marketplaces list for each country. It is a starting point, not a recommendation: we have not read each provider's rules, and a method being listed elsewhere does not mean the provider allows it.",
  "Instant bank-to-bank methods in the seller's own name are usually the safest place to start. Wallet apps and card-funded methods are more likely to be for personal use only or open to disputes.",
  "Seeds offers are priced in US dollars today. To take a local method, add it as your own payment method on the offer and state the currency and exchange rate you use in your public terms.",
  "Accept only methods you hold in your own name, in a country where you may lawfully sell.",
];

export const PAY_LAW: GuidePoint[] = [
  { title: "United States: selling as a business is regulated", body: "FinCEN, the US Treasury's financial-crimes bureau, says a person in the business of buying and selling crypto, which it calls a P2P exchanger, must comply with the Bank Secrecy Act as a money transmitter, \"regardless of the regularity or formality of such transactions\". That means registering with FinCEN and running an anti-money-laundering program. Many states also license money transmitters; we have not reviewed each state." },
  { title: "Other countries", body: "Rules differ by country and we have not reviewed them. Many countries require registration or a licence to exchange crypto for money as a business. Check before you post offers." },
  { title: "Taxes", body: "Money you make from selling is usually taxable. Keep your records and ask a tax professional." },
  { title: "This is training, not legal advice", body: "Seeds is not your lawyer or accountant. You are responsible for following the law and your payment providers' rules where you live." },
];
export const PAY_LAW_SOURCES: PaySource[] = [SRC.fincen];
