/** To the Moon 5-day training agenda (Admin → To the Moon → Agenda). Draft content for Bobby to edit. */
export type Quiz = { q: string; options: string[]; answer: number };
export type Module = { title: string; minutes: number; points: string[]; quiz: Quiz[]; added?: boolean };
export type Day = { day: number; title: string; goal: string; modules: Module[] };

export const CLASS_MINUTES = 90;
export const QA_MINUTES = 30;
export const POINTS_PER_QUESTION = 1;

export const AGENDA: Day[] = [
  {
    day: 1, title: "Fundamentals", goal: "Why honest money matters, how to hold it safely, and why Seeds is built the way it is.",
    modules: [
      { title: "Crypto principles — good money, and why it matters", minutes: 12, points: [
        "What makes money good: scarce, portable, divisible, hard to fake, no one can print more.",
        "The 300-year banking stranglehold: central banks, inflation, and who benefits from new money.",
        "Bitcoin and TEXITcoin as an exit: rules written in code, not in a boardroom.",
      ], quiz: [
        { q: "Which is a sign of good money?", options: ["Anyone can print more", "Its price only ever goes up", "Its supply is limited and predictable", "Only banks can hold it"], answer: 2 },
        { q: "What usually happens to savings when lots of new money is printed?", options: ["Nothing changes", "They are protected by the bank", "They buy less over time", "They buy more over time"], answer: 2 },
        { q: "What sets the rules for a coin like TXC?", options: ["A bank's board", "The exchange", "Public code everyone can check", "Whoever owns the most coins"], answer: 2 },
      ]},
      { title: "Wallet principles", minutes: 12, points: [
        "A seed phrase is the master key: anyone with the words owns the coins.",
        "Hot wallet (online, convenient) vs cold storage (offline, safest for savings).",
        "Keep it safe: write it down, never type it into a website, chat or screenshot.",
        "Recent problems: fake support agents, phishing sites, poisoned addresses.",
        "Self-custody matters: exchanges that held customer coins have frozen or lost them.",
      ], quiz: [
        { q: "Someone 'from support' asks for your seed phrase. You:", options: ["Post it in the group chat to check", "Never share it — no real helper will ask", "Share half of it", "Send it so they can help"], answer: 1 },
        { q: "Cold storage is best for…", options: ["Long-term savings", "Coins you trade every minute", "Coins you'll spend today", "Nothing"], answer: 0 },
        { q: "Why does self-custody matter?", options: ["It earns guaranteed interest", "It has no fees", "No company can freeze or lose your coins", "It's faster"], answer: 2 },
      ]},
      { title: "CryptoU principles — cryptoU.ai", minutes: 10, points: [
        "First public showing of the CryptoU learning platform.",
        "Live walkthrough: sign up, pick a course, track progress.",
        "How CryptoU and this class fit together: keep learning after Day 5.",
      ], quiz: [
        { q: "What is CryptoU?", options: ["A coin", "A crypto exchange", "A wallet", "A learning platform"], answer: 3 },
        { q: "Where do you find it?", options: ["seeds.honest.money/u", "An app store only", "cryptoU.ai", "A Telegram group"], answer: 2 },
        { q: "When should you use CryptoU?", options: ["Any time, to keep learning after class", "Only during class", "Never", "Only after you finish all five days"], answer: 0 },
      ]},
      { title: "Seeds principles", minutes: 12, points: [
        "Your trading pocket: coins stay in a pocket only you control; Seeds never holds them.",
        "'In trades': coins set aside for open orders stay in your pocket but can't be moved until the order ends.",
        "Non-custodial means Seeds can't freeze, lend or lose your funds.",
        "CEX vs DEX: Seeds gives exchange-style order books with DEX-style self-custody.",
        "Why a trustworthy exchange matters: proof pages, audits, no hidden fees.",
      ], quiz: [
        { q: "Who controls the coins in your Seeds trading pocket?", options: ["You", "Seeds", "A bank", "Your Telegram contacts"], answer: 0 },
        { q: "Coins marked 'In trades' are…", options: ["Moved to another exchange", "Still yours, set aside for an open order", "Sent to Seeds", "Lost"], answer: 1 },
        { q: "Seeds combines…", options: ["Stocks with bonds", "Only peer-to-peer", "Banking with loans", "Order books with self-custody"], answer: 3 },
      ]},
      { title: "TXC market principles — the road to the top 100", minutes: 10, points: [
        "Rankings follow market value and real trading volume.",
        "A healthy market needs both buyers and sellers at many prices.",
        "How new participants help: place real orders, trade regularly, bring friends.",
      ], quiz: [
        { q: "What does a coin need to climb the rankings?", options: ["Fewer holders", "A celebrity endorsement", "A new logo", "More value and real trading volume"], answer: 3 },
        { q: "A healthy order book has…", options: ["One big order", "Only buyers", "Only sellers", "Buyers and sellers at many prices"], answer: 3 },
        { q: "How can a new member help TXC?", options: ["Hold it on another exchange", "Do nothing", "Tell everyone to sell", "Place real orders and trade"], answer: 3 },
      ]},
      { title: "The $100,000 Ignition Fund", minutes: 10, points: [
        "What the fund is and where the money comes from.",
        "How it's used: showing what happens when money and community meet the market.",
        "How members can follow along and take part.",
      ], quiz: [
        { q: "How big is the Ignition Fund?", options: ["$10,000", "$1,000,000", "$500", "$100,000"], answer: 3 },
        { q: "What is the fund meant to show?", options: ["How to mine", "How to borrow", "What happens when money and community meet the market", "How to avoid taxes"], answer: 2 },
        { q: "Who can take part?", options: ["Only staff", "Only people outside the community", "Members of the community", "Only banks"], answer: 2 },
      ]},
      { title: "We have the tools now", minutes: 8, points: [
        "What exists today that didn't a year ago: Seeds, TSD, swaps, P2P, AI baskets.",
        "Not just a bridge until utility arrives — a bridge into the real world of crypto.",
      ], quiz: [
        { q: "Seeds is best described as…", options: ["A placeholder until later", "A savings bank", "A video game", "A bridge into the real world of crypto"], answer: 3 },
        { q: "Which of these is live today?", options: ["Swaps and P2P", "Nothing yet", "Only a waitlist", "Only stock trading"], answer: 0 },
        { q: "Compared to a year ago, members now have…", options: ["The same tools", "Working tools to trade and grow the market", "Fewer tools", "No working tools at all"], answer: 1 },
      ]},
      { title: "Securing your account", minutes: 16, added: true, points: [
        "Honest.Money sign-in (HME SSO) — no email/password to steal.",
        "Turn on two-factor (authenticator app).",
        "Connect Telegram — every send from your pocket needs your tap.",
        "Confirm your email — withdrawals send you a code.",
        "Hands-on: everyone finishes all four before leaving.",
      ], quiz: [
        { q: "Every send from your pocket needs…", options: ["A phone call", "Your Telegram tap", "Nothing", "An email to Seeds staff"], answer: 1 },
        { q: "How do you sign in to Seeds?", options: ["Email and password", "Facebook", "A one-time code by text message", "Honest.Money sign-in or your coin/wallet key"], answer: 3 },
        { q: "A withdrawal asks for…", options: ["Only a password", "Nothing", "Only your username", "Email code, 2FA code and Telegram tap"], answer: 3 },
      ]},
    ],
  },
  {
    day: 2, title: "Buy crypto", goal: "Fund your pocket and make your first buys of TXC, ISK and ZCU.",
    modules: [
      { title: "Buying basics — order books, swaps, P2P", minutes: 10, points: [
        "Three ways to buy: order book (set your price), swap (instant, coin to coin), P2P (person to person).",
        "When to use each one.",
      ], quiz: [
        { q: "Which lets you set your own price?", options: ["Mining", "Order book", "Neither", "Swap"], answer: 1 },
        { q: "Which trades directly with another person?", options: ["P2P", "Only cash deals", "Swap", "Order book only"], answer: 0 },
        { q: "Which is instant, coin to coin?", options: ["Bank transfer", "Swap", "P2P", "Mining"], answer: 1 },
      ]},
      { title: "What is TSD?", minutes: 10, added: true, points: [
        "TSD = Texas Stable Dollar, the stablecoin Seeds settles in, issued on TEXITcoin's Omni layer.",
        "Meant to hold steady at $1, so it's the 'cash' side of every TXC, ISK and ZCU market.",
        "Get or redeem it from the issuer at tsd.honest.money, or swap into it on Seeds.",
      ], quiz: [
        { q: "TSD stands for…", options: ["Total Seeds Deposit", "TEXIT Supply Data", "Total Swap Dollar", "Texas Stable Dollar"], answer: 3 },
        { q: "TSD aims to be worth about…", options: ["Whatever TXC is", "$100", "$1", "Exactly what one gold ounce is"], answer: 2 },
        { q: "TSD lives on…", options: ["Bitcoin only", "A bank", "Ethereum only", "TEXITcoin's Omni layer"], answer: 3 },
      ]},
      { title: "Funding your pocket", minutes: 15, points: [
        "Find your deposit address in Account → Deposit; only send the coin and network shown.",
        "Coins on their way show as grey 'arriving' and become spendable after confirmation.",
        "Keep a little ETH for network fees if you'll use Ethereum or Base.",
      ], quiz: [
        { q: "Sending a coin on the wrong network can…", options: ["Speed it up", "Lose it", "Double it", "Turn it into a different coin"], answer: 1 },
        { q: "A grey 'arriving' note means…", options: ["It's in trades", "The deposit is on its way, not spendable yet", "It failed", "It's been doubled"], answer: 1 },
        { q: "Where do you get your deposit address?", options: ["Any website that asks", "Email from a stranger", "A chat group", "Account → Deposit"], answer: 3 },
      ]},
      { title: "Routes", minutes: 10, points: [
        "A route is the path a swap takes, sometimes in two steps (e.g. BTC → TSD → ZCU).",
        "Seeds picks the fastest, cheapest route and shows each step before you tap.",
      ], quiz: [
        { q: "A route is…", options: ["The path a swap takes", "A password", "A trading fee", "A bus line"], answer: 0 },
        { q: "BTC to native ZCU today goes…", options: ["Directly in one hop", "It can't", "BTC → TSD, then buy ZCU on its order book", "Through a bank first"], answer: 2 },
        { q: "Before you confirm, Seeds shows…", options: ["A random guess at the price", "Each step of the route", "Nothing", "Only the fee"], answer: 1 },
      ]},
      { title: "Swaps", minutes: 15, points: [
        "Pick from/to coin, see the quote, tap once in Telegram.",
        "Watch the status of each step; 'Got' shows what actually arrived.",
        "No Seeds swap fee; network fees still apply.",
      ], quiz: [
        { q: "To approve a swap you…", options: ["Tap in Telegram", "Call Seeds support", "Wait a day", "Email Seeds"], answer: 0 },
        { q: "Does Seeds charge a swap fee today?", options: ["No, only network fees", "Yes, 1% plus network fees", "Yes, 5%", "Yes, $10"], answer: 0 },
        { q: "'Got' shows…", options: ["The fee", "The price before fees", "What you hoped for", "What actually arrived"], answer: 3 },
      ]},
      { title: "The order book", minutes: 15, points: [
        "Bids (buyers) and asks (sellers), the spread between them, and the trade tape.",
        "Reading depth: how much is waiting at each price.",
      ], quiz: [
        { q: "Bids are…", options: ["Fees", "Sell orders", "Buy orders", "Network fees"], answer: 2 },
        { q: "The spread is…", options: ["A wallet's address", "The gap between best buy and best sell", "A chart", "A fee"], answer: 1 },
        { q: "The trade tape shows…", options: ["Recent completed trades", "Deposits", "Your account balance", "Open orders"], answer: 0 },
      ]},
      { title: "Hands-on: buy TXC, ISK and ZCU", minutes: 15, points: [
        "Everyone places a small buy on TXC/TSD, ISK/TSD and ZCU/TSD.",
        "One Telegram tap when the order is placed — never after a match.",
      ], quiz: [
        { q: "When do you tap Telegram for an order?", options: ["When you place it", "Only once a week", "Never", "After every match"], answer: 0 },
        { q: "TXC, ISK and ZCU trade against…", options: ["Gold", "Dollars in a bank", "Bitcoin only", "TSD"], answer: 3 },
        { q: "If you can't pay for an order, Seeds…", options: ["Lends you money", "Charges you a penalty", "Refuses to place it", "Places it anyway"], answer: 2 },
      ]},
    ],
  },
  {
    day: 3, title: "Sell crypto", goal: "Sell well, manage open orders, and move coins out safely.",
    modules: [
      { title: "Selling basics", minutes: 10, points: ["Why and when people sell: take profit, rebalance, pay bills.", "Selling into TSD vs out to another coin."], quiz: [
        { q: "Selling TXC on Seeds usually gets you…", options: ["Nothing", "TSD", "Free coins", "Cash in the mail"], answer: 1 },
        { q: "A reason to sell is…", options: ["Seeds forces you", "Every Tuesday", "Taking profit", "Seeds says so"], answer: 2 },
        { q: "Where do sold coins' proceeds go?", options: ["Your own pocket", "Seeds' account", "A random wallet", "A bank"], answer: 0 },
      ]},
      { title: "Market vs limit orders", minutes: 15, points: ["Market: fills now at the best price available.", "Limit: only fills at your price or better.", "Slippage on thin books — why limit orders protect you."], quiz: [
        { q: "A limit order fills…", options: ["At any price", "Every few seconds no matter what", "Only at your price or better", "Never"], answer: 2 },
        { q: "A market order…", options: ["Is free", "Only on weekends", "Fills now at the best available price", "Waits for your price"], answer: 2 },
        { q: "On a thin book, which protects you best?", options: ["Neither", "Always ignored", "Limit order", "Market order"], answer: 2 },
      ]},
      { title: "Managing open orders", minutes: 10, added: true, points: ["Partial fills, cancelling, 'In trades' balances.", "Moving coins out of your pocket cancels your newest orders automatically."], quiz: [
        { q: "A partial fill means…", options: ["Your order was doubled", "It failed", "Some of your order traded", "It was cancelled"], answer: 2 },
        { q: "Coins 'In trades' can't be…", options: ["Withdrawn until the order ends", "Counted", "Seen", "Sent to Seeds"], answer: 0 },
        { q: "If you move coins out, Seeds…", options: ["Ignores it", "Cancels your newest orders", "Freezes your account", "Sends you a bonus"], answer: 1 },
      ]},
      { title: "Withdrawing", minutes: 20, added: true, points: ["Send to an outside address: email code + 2FA + Telegram tap.", "Double-check the full address — never copy from history (address poisoning).", "Network fee limits per send."], quiz: [
        { q: "Best way to get a withdrawal address?", options: ["A stranger's message", "Ask in a group chat", "From the receiving wallet itself", "Copy from your history"], answer: 2 },
        { q: "Address poisoning is…", options: ["A look-alike address sent as dust to trick you", "A fee", "A virus", "A faster type of withdrawal"], answer: 0 },
        { q: "A withdrawal needs…", options: ["Email code, 2FA and Telegram tap", "A phone call", "Only your username", "Nothing"], answer: 0 },
      ]},
      { title: "Holding TSD & your records", minutes: 15, points: ["Holding TSD between trades: stable value, ready to buy dips.", "Activity page: every deposit, trade and withdrawal for your records."], quiz: [
        { q: "Why hold TSD between trades?", options: ["It's guaranteed to rise", "It's required", "Stable value, ready to buy", "It always goes up 10x"], answer: 2 },
        { q: "Your full history lives in…", options: ["Nowhere", "Activity", "Your email inbox", "Telegram only"], answer: 1 },
        { q: "Keeping records helps with…", options: ["Nothing", "Making your password stronger", "Faster trades", "Taxes and tracking results"], answer: 3 },
      ]},
      { title: "Hands-on: limit sell + withdraw", minutes: 20, points: ["Place a limit sell above market, then cancel it.", "Make a tiny test withdrawal to your own wallet."], quiz: [
        { q: "A test withdrawal should be…", options: ["To a friend", "Small", "A stranger's address", "Your whole balance"], answer: 1 },
        { q: "A limit sell above market will…", options: ["Fill instantly", "Be refused", "Wait until price reaches it", "Be sold at market price"], answer: 2 },
        { q: "Cancelling an order returns coins to…", options: ["Available in your pocket", "Your Telegram chat", "The buyer", "Seeds"], answer: 0 },
      ]},
    ],
  },
  {
    day: 4, title: "Peer to peer", goal: "Buy and sell directly with other members, safely.",
    modules: [
      { title: "Profile setup", minutes: 15, points: ["Handle, bio, hours, languages, payment methods.", "Payment details stay private — only shown to your trade partner."], quiz: [
        { q: "Who sees your payment details?", options: ["Only your trade partner", "Seeds' support team", "Everyone", "Google"], answer: 0 },
        { q: "Your seller score is built by…", options: ["Completed trades", "Followers", "Number of friends invited", "Paying Seeds"], answer: 0 },
        { q: "Setting your hours helps…", options: ["Nothing", "Raise prices", "Buyers know when you'll answer", "Make your account private"], answer: 2 },
      ]},
      { title: "Sales listing", minutes: 15, points: ["Price, min/max range, accepted payments.", "Listings show only 'funds verified' — never your balance.", "The max is cut to what your pocket covers."], quiz: [
        { q: "Listings show your…", options: ["Full balance", "'Funds verified' badge only", "Your phone number", "Home address"], answer: 1 },
        { q: "If your pocket can't cover the max, Seeds…", options: ["Lowers the max", "Lets it go", "Raises your price automatically", "Deletes your account"], answer: 0 },
        { q: "A range lets buyers…", options: ["Change your price", "Choose an amount between min and max", "Pay nothing", "Skip the payment step"], answer: 1 },
      ]},
      { title: "How to sell to a buyer", minutes: 20, points: ["Accept, confirm payment really arrived, then release with your Telegram tap.", "Never release on a screenshot."], quiz: [
        { q: "Release coins when…", options: ["Immediately", "You've confirmed the payment arrived", "The buyer sends a screenshot", "The buyer says they paid"], answer: 1 },
        { q: "Releasing needs…", options: ["Your password", "Your Telegram tap", "Nothing", "Seeds' approval"], answer: 1 },
        { q: "Does Seeds hold the coins during P2P?", options: ["No — they stay in your pocket until you release", "Yes", "Sometimes", "Only for big trades"], answer: 0 },
      ]},
      { title: "How to buy from a seller", minutes: 20, points: ["Choose a seller by score, pay exactly as instructed, mark paid.", "Coins arrive in your pocket when the seller releases."], quiz: [
        { q: "Choose sellers by…", options: ["Score and completed trades", "Random", "Highest price", "Lowest score"], answer: 0 },
        { q: "After paying you…", options: ["Pay again", "Mark the trade paid", "Leave a review", "Do nothing"], answer: 1 },
        { q: "You should pay…", options: ["However you like", "In gift cards", "Wait for the seller to message you", "Exactly as the seller's instructions say"], answer: 3 },
      ]},
      { title: "P2P safety & disputes", minutes: 20, added: true, points: ["Common scams: fake payment proof, chargebacks, off-platform chats.", "Open a dispute instead of arguing; keep everything in the trade chat."], quiz: [
        { q: "Someone wants to finish the deal off-platform. You:", options: ["Stay in the trade chat", "Agree and share your bank login", "Send coins first", "Go with it"], answer: 0 },
        { q: "If something goes wrong you…", options: ["Message the buyer to pay again", "Delete the app", "Release anyway", "Open a dispute"], answer: 3 },
        { q: "A chargeback risk is highest with…", options: ["Reversible payment methods", "Crypto sent on-chain", "Coins", "Cash in hand"], answer: 0 },
      ]},
    ],
  },
  {
    day: 5, title: "AI baskets & how you can help", goal: "Put a hands-off plan to work and grow the ecosystem.",
    modules: [
      { title: "Discover AI baskets", minutes: 15, points: ["Seeds AI builds a basket of buyable coins and rebalances on a schedule.", "Plans start in TSD; you see every buy."], quiz: [
        { q: "An AI basket is…", options: ["A savings account", "A loan", "A set of coins managed by a plan", "A single coin"], answer: 2 },
        { q: "AI baskets buy only…", options: ["Stocks", "Any coin on earth", "Only coins Seeds picks at random", "Coins Seeds can actually buy"], answer: 3 },
        { q: "Your basket coins sit in…", options: ["A bank", "Stored on a USB stick", "Seeds' wallet", "Your own pocket"], answer: 3 },
      ]},
      { title: "DMA explained", minutes: 15, points: ["DMA = day moving average: the average price over the last N days (e.g. 50 or 100).", "A plan can skip coins trading below their average — avoiding falling knives."], quiz: [
        { q: "A 50-day moving average is…", options: ["A fee", "The average price over the last 50 days", "The highest price this year", "Tomorrow's price"], answer: 1 },
        { q: "Price below its DMA often means…", options: ["A sure sign to sell everything", "A downtrend", "Nothing", "Guaranteed rise"], answer: 1 },
        { q: "A plan using DMA might…", options: ["Buy only falling coins", "Skip coins below their average", "Buy one random coin", "Sell everything"], answer: 1 },
      ]},
      { title: "Pick your basket & lock it in", minutes: 20, points: ["Compare plans, pick one, lock it in.", "'Buy now anyway' if it's waiting in TSD — rules look forward from there.", "One Telegram tap under your limit."], quiz: [
        { q: "'Buy now anyway' does what?", options: ["Starts buying now and resets the clock", "Locks your coins forever", "Withdraws", "Cancels the plan"], answer: 0 },
        { q: "Locking in a plan means…", options: ["Seeds owns it", "Seeds changes them daily", "You can never withdraw", "Its rules stay fixed going forward"], answer: 3 },
        { q: "Buys under your limit need…", options: ["A 2FA code each time", "A phone call", "Nothing at all", "One Telegram tap"], answer: 3 },
      ]},
      { title: "How you can help", minutes: 15, points: ["Listings: introduce coin projects to /list.", "Influencers: share your invite link (seeds.honest.money/invite/…).", "Trade regularly — volume and both sides of the book."], quiz: [
        { q: "Where do coin projects apply to list?", options: ["Telegram DMs", "Email Seeds staff", "Nowhere", "/list"], answer: 3 },
        { q: "How do you invite friends?", options: ["Share your seed phrase", "Pay Seeds a fee", "Your invite link", "Share your password"], answer: 2 },
        { q: "What helps the TXC market most?", options: ["Doing nothing", "Real, regular trading", "Selling all your coins at once", "Leaving"], answer: 1 },
      ]},
      { title: "Final review & score", minutes: 25, added: true, points: ["Recap of all five days.", "Final score announced; certificates and next steps (CryptoU, Spark class)."], quiz: [] },
    ],
  },
];

export const totalQuestions = (days: Day[] = AGENDA) => days.reduce((n, d) => n + d.modules.reduce((m, x) => m + x.quiz.length, 0), 0);
export const dayMinutes = (d: Day) => d.modules.reduce((n, m) => n + m.minutes, 0);
