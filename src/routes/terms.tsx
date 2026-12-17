import { createFileRoute, Link } from "@tanstack/react-router";
import { B, Callout, DocLayout, List, Section, Sub, linkCls, type TocItem } from "@/components/site/LegalDoc";

export const Route = createFileRoute("/terms")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Terms of Use — Seeds" },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
      {
        name: "description",
        content:
          "The agreement between you and Seeds: eligibility, your wallet and keys, trading and settlement, the P2P marketplace, swaps, fees, prohibited conduct, disclaimers, liability and disputes.",
      },
      { property: "og:title", content: "Terms of Use — Seeds" },
      {
        property: "og:description",
        content:
          "The full agreement for using Seeds: who can use it, how trades settle, what Seeds does and does not do, and how disputes are handled.",
      },
    ],
  }),
  component: Terms,
});

const toc: TocItem[] = [
  { id: "summary", label: "Key points" },
  { id: "agreement", label: "This agreement" },
  { id: "definitions", label: "Words we use" },
  { id: "eligibility", label: "Who can use Seeds" },
  { id: "restricted", label: "Restricted places and sanctions" },
  { id: "account", label: "Your account and security" },
  { id: "wallet", label: "Your wallet, keys and trading pocket" },
  { id: "services", label: "The services" },
  { id: "trading", label: "Orders, trades and settlement" },
  { id: "p2p", label: "P2P marketplace" },
  { id: "swaps", label: "Swaps, bridges and outside networks" },
  { id: "transfers", label: "Deposits, withdrawals and sends" },
  { id: "automation", label: "Seeds AI and automated tools" },
  { id: "api", label: "API, bots and integrations" },
  { id: "fees", label: "Fees and taxes" },
  { id: "programs", label: "Classes, competitions and rewards" },
  { id: "listings", label: "Coin listings and sponsored content" },
  { id: "conduct", label: "Prohibited conduct" },
  { id: "enforcement", label: "Suspension and restrictions" },
  { id: "ip", label: "Ownership, licence and your content" },
  { id: "third-parties", label: "Third-party services" },
  { id: "advice", label: "No advice, no fiduciary duty" },
  { id: "risk", label: "Risks you accept" },
  { id: "warranty", label: "Disclaimers" },
  { id: "liability", label: "Limits on our liability" },
  { id: "indemnity", label: "Indemnity and release" },
  { id: "disputes", label: "Disputes, arbitration and governing law" },
  { id: "termination", label: "Closing your account and ending these Terms" },
  { id: "changes", label: "Changes to these Terms" },
  { id: "notices", label: "Notices and electronic communications" },
  { id: "general", label: "General terms" },
  { id: "contact", label: "Contact" },
];

function Terms() {
  return (
    <DocLayout
      kicker="Terms of use · Last updated 17 December 2026 · About 25 minutes"
      title="Terms of Use"
      intro={
        <p>
          These Terms are the agreement between you and Seeds. They explain who may use Seeds, what
          Seeds does and does not do, what you are responsible for, and how problems are handled.
          Please read them in full. By using Seeds you agree to them.
        </p>
      }
      toc={toc}
    >
      <Section id="summary" n={1} title="Key points">
        <Callout tone="primary">
          This summary is here to help you. It is not a substitute for the full Terms, and where
          the two differ, the full Terms apply.
        </Callout>
        <List
          items={[
            <><B>Seeds is software, not a bank.</B> It helps members trade with each other from wallets they control. Your balances are not deposits and are not insured.</>,
            <><B>Your keys are yours.</B> Seeds never has your recovery phrase or the keys to your savings. If you lose your recovery phrase, nobody can restore your funds.</>,
            <><B>Blockchain payments cannot be undone.</B> Check every address, amount and network before you confirm.</>,
            <><B>You can lose money.</B> Crypto prices move sharply and some coins have little trading. Read the <Link to="/risk" className={linkCls}>Risk Disclosure</Link>.</>,
            <><B>Nothing on Seeds is advice.</B> You make your own decisions and are responsible for them, including your taxes.</>,
            <><B>You must be 18 or older</B>, allowed to use Seeds where you live, and not subject to sanctions.</>,
            <><B>P2P deals are between members.</B> Seeds provides the marketplace and dispute help but is not a party to the deal and does not handle the regular-money payment.</>,
            <><B>No market abuse.</B> Wash trading, spoofing, fraud and evading restrictions are forbidden and can end your access.</>,
            <><B>Our liability is limited</B>, and disputes with Seeds go to binding individual arbitration, not class actions. See sections 24 to 27.</>,
          ]}
        />
      </Section>

      <Section id="agreement" n={2} title="This agreement">
        <Sub title="2.1 Who we are">
          <p>
            Seeds is a crypto trading service at seeds.honest.money and part of the{" "}
            <a href="https://honest.money" target="_blank" rel="noreferrer noopener" className={linkCls}>
              Honest Money Ecosystem
            </a>
            . Seeds is operated by Honest.Money. In these Terms, “Seeds”, “we”, “us” and “our” mean
            Honest.Money, together with its owners, officers, staff, contractors and affiliates
            where the context allows. “You” means any person or organisation that visits or uses Seeds.
          </p>
        </Sub>
        <Sub title="2.2 How you accept">
          <p>
            You accept these Terms when you sign in, link a wallet, place an order, open or answer a
            P2P offer, start a swap, register for a class, apply to list a coin, create an API key,
            or otherwise use any part of Seeds. If you do not agree, do not use Seeds.
          </p>
        </Sub>
        <Sub title="2.3 Documents that form part of these Terms">
          <List
            items={[
              <>the <Link to="/risk" className={linkCls}>Risk Disclosure</Link>, which describes the risks you accept;</>,
              <>the <Link to="/privacy" className={linkCls}>Privacy Policy</Link>, which explains how we handle your information;</>,
              "any rules, limits, prices and notices shown to you inside Seeds for a particular feature, class, competition, listing or promotion (“Additional Terms”).",
            ]}
          />
          <p>
            If Additional Terms conflict with these Terms, the Additional Terms apply to that
            feature only. Pages such as the Manifesto, Help Center, news posts and marketing
            material describe Seeds but are not part of this agreement.
          </p>
        </Sub>
        <Sub title="2.4 Beta service">
          <p>
            Seeds is in beta. Features may be incomplete, limited to testers, changed, paused or
            removed, and limits may be lower than they will be later. Beta trading uses real funds.
            Each feature shows its current status; a feature marked as testing, paused or coming
            soon is not promised to you.
          </p>
        </Sub>
      </Section>

      <Section id="definitions" n={3} title="Words we use">
        <List
          items={[
            <><B>Account</B> means your Seeds profile and everything recorded against it.</>,
            <><B>Coins</B> means cryptocurrencies, tokens, stablecoins and other digital assets, whether or not Seeds lists them.</>,
            <><B>Wallet</B> means software or hardware, provided by you or a third party, that creates and keeps your keys.</>,
            <><B>Recovery phrase</B> means the words or other secret from which your wallet’s keys are made.</>,
            <><B>Trading pocket</B> means the separate part of your wallet that you link to Seeds for trading, kept apart from your savings.</>,
            <><B>Order</B> means an instruction you give Seeds to buy, sell, swap or send coins.</>,
            <><B>Trade</B> means two matched orders, or an accepted P2P offer.</>,
            <><B>Settlement</B> means the blockchain payments that complete a trade.</>,
            <><B>Network</B> means a blockchain or protocol, such as TEXITcoin, Bitcoin, Ethereum, Base or THORChain.</>,
            <><B>Third-party service</B> means any wallet, network, protocol, bridge, payment app, bank, data source or other service that Seeds does not operate.</>,
            <><B>Member</B> means anyone with an account.</>,
          ]}
        />
      </Section>

      <Section id="eligibility" n={4} title="Who can use Seeds">
        <p>By using Seeds you confirm, each time you use it, that:</p>
        <List
          items={[
            "you are at least 18 years old and old enough to make a binding contract where you live;",
            "you have the legal capacity and authority to agree to these Terms;",
            "if you use Seeds for a company or other organisation, you are authorised to bind it, and “you” includes that organisation;",
            "using Seeds, and each coin and feature you use, is lawful for you in the place where you live and the place you are using it from;",
            "you are not barred from using Seeds under section 5, and we have not previously closed or restricted your account for breaking these Terms;",
            "the coins and money you use belong to you or you are authorised to use them, and they do not come from unlawful activity;",
            "you are acting for yourself and not secretly for someone else.",
          ]}
        />
        <p>
          Seeds does not decide whether a coin or feature is legal for you. Showing a coin, market
          or feature is not a statement that you are allowed to use it.
        </p>
      </Section>

      <Section id="restricted" n={5} title="Restricted places and sanctions">
        <p>You may not use Seeds if you are:</p>
        <List
          items={[
            "located in, organised in, or ordinarily resident in a country or region that is subject to comprehensive sanctions or an embargo by the United States, the United Kingdom, the European Union or the United Nations;",
            "named on, or owned or controlled by anyone named on, a sanctions list kept by any of those authorities;",
            "acting for or on behalf of any such person or place;",
            "in a place where using Seeds, or the feature you are using, is against the law.",
          ]}
        />
        <p>
          Cross-chain swaps rely on outside partners who apply their own restrictions. At the date
          of these Terms, swaps are not available to anyone in Belarus, Burma (Myanmar), Côte
          d’Ivoire, Cuba, the Democratic Republic of the Congo, Iran, Iraq, Liberia, North Korea,
          Sudan, Syria or Zimbabwe, in addition to the places and people described above. This list
          can change without notice.
        </p>
        <p>
          You must not use a VPN, proxy or any other method to hide where you are or to get around
          a restriction. We may block, restrict or refuse any account, address, order or payment
          where we reasonably believe sanctions or other laws require it, and we may report it to
          the authorities.
        </p>
      </Section>

      <Section id="account" n={6} title="Your account and security">
        <Sub title="6.1 Signing in">
          <p>
            You sign in through Honest.Money or another sign-in method Seeds offers. Those methods
            may have their own terms, which are between you and their provider. Information you
            give us must be true, current and your own.
          </p>
        </Sub>
        <Sub title="6.2 One person, one account">
          <p>
            Your account is personal to you. You may not sell, rent, lend or share it, open
            accounts to get around a limit or restriction, or use another person’s account.
          </p>
        </Sub>
        <Sub title="6.3 Keeping it safe">
          <List
            items={[
              "Keep your devices, email, authenticator app, Telegram account, PIN, API keys and wallet secure.",
              "Seeds staff will never ask for your recovery phrase, authenticator codes, PIN or API secret. Anyone who asks is not Seeds.",
              "Some actions need extra confirmation, such as an authenticator code, an email code or an approval in Telegram. You must not share or forward those confirmations.",
              "Tell us straight away if you think someone else has accessed your account or a linked wallet.",
            ]}
          />
        </Sub>
        <Sub title="6.4 Your responsibility for activity">
          <p>
            We are entitled to treat every instruction that comes from your account, your linked
            wallet, your API keys or your confirmed devices as coming from you. You are responsible
            for all of it, including activity by anyone you allowed to use them and anyone who got
            access because your security failed.
          </p>
        </Sub>
      </Section>

      <Section id="wallet" n={7} title="Your wallet, keys and trading pocket">
        <Sub title="7.1 You keep your keys">
          <p>
            Your wallet and its recovery phrase are created and kept by the wallet you choose (such
            as HME Wallet, a Cold Storage Coin, HME Vault or another wallet), not by Seeds. Seeds
            never creates, imports, receives or stores a recovery phrase, and never receives the
            keys to your savings. If you lose your recovery phrase,{" "}
            <B>nobody — including us — can restore access to your funds.</B> Back up your phrase
            offline before funding your wallet.
          </p>
        </Sub>
        <Sub title="7.2 Your trading pocket">
          <p>
            To trade, you link a trading pocket from your wallet. When you link it, you choose and
            authorise what Seeds may do with that pocket. Depending on the access you grant, Seeds
            may hold an encrypted key that is limited to that trading pocket and use it to carry
            out the orders, trades and sends you have authorised. That key cannot reach your
            savings or any other part of your wallet.
          </p>
          <p>
            You authorise Seeds to build, sign and broadcast the payments needed to settle your
            orders and trades and to complete sends you have confirmed, within the limits and
            checks shown in Seeds. You can end that access by unlinking or revoking the pocket.
            Trades already being settled when you do so may still complete.
          </p>
        </Sub>
        <Sub title="7.3 What “non-custodial” means here">
          <p>
            Seeds is designed so that your coins stay in wallets you control wherever we can.
            “Non-custodial” describes how the software is built. It is not a promise that you
            cannot lose money, and the access you grant to a trading pocket gives Seeds real
            ability to move the coins in that pocket. Keep in a trading pocket only what you are
            actively trading.
          </p>
        </Sub>
        <Sub title="7.4 Your wallet is your responsibility">
          <p>
            We do not operate, and are not responsible for, any wallet you use, even one from the
            Honest Money Ecosystem. We make no promise that Seeds will work with a particular
            wallet, coin, network, device or browser. Loss caused by a lost phrase, a compromised
            device, a wallet fault or your own mistake is yours.
          </p>
        </Sub>
      </Section>

      <Section id="services" n={8} title="The services">
        <p>Seeds may offer, among other things:</p>
        <List
          items={[
            "an exchange where members’ orders are matched and settled between their own wallets;",
            "a P2P marketplace where members trade coins for regular money with each other;",
            "swaps, bridges and pool trades carried out through outside networks;",
            "sends and withdrawals from your trading pocket to addresses you choose;",
            "Seeds AI and other automated tools that follow rules you set;",
            "an API for bots, data and integrations;",
            "classes, competitions and rewards;",
            "coin listings and labelled sponsored placements.",
          ]}
        />
        <p>
          We may add, change, limit, pause or remove any coin, market, network, feature or limit at
          any time, with or without notice, including for security, legal or commercial reasons.
          Availability can differ by member, place, coin and wallet. We do not promise that Seeds,
          or any part of it, will be available at any particular time or at all.
        </p>
      </Section>

      <Section id="trading" n={9} title="Orders, trades and settlement">
        <Sub title="9.1 Your orders">
          <List
            items={[
              "Every order is your own decision and your own instruction. We do not solicit orders or check whether a trade suits you.",
              "Once you place or confirm an order it may match immediately. A matched order is binding and cannot be cancelled.",
              "You must have, and keep, enough coins and network-fee money in your trading pocket to pay for your open orders. Seeds may refuse an order you cannot pay for.",
              "Coins set aside for open orders or trades may be unavailable to withdraw or swap until the order ends. If you move them anyway, Seeds may cancel your orders.",
              "We may reject, cancel or limit any order, including where it appears to be a mistake, breaks these Terms, or cannot be settled safely.",
            ]}
          />
        </Sub>
        <Sub title="9.2 Prices and matching">
          <p>
            Prices come from members’ orders and outside sources. They can be delayed, thin or
            wrong. A market order can fill at a worse price than you expected. Seeds does not
            promise the best price or best execution and is not your broker or agent in finding
            one. Seeds may operate its own market-making activity and, where it does, trades on the
            same terms as other members.
          </p>
        </Sub>
        <Sub title="9.3 Settlement">
          <p>
            Trades settle by blockchain payments sent from each side’s trading pocket to the
            other. Each payment is built and signed from the access you granted, broadcast to its
            network, and tracked until it is confirmed. A trade is finished only when both sides are
            confirmed.
          </p>
          <List
            items={[
              <><B>Blockchain payments are final.</B> We cannot recall, reverse or change a payment once it is broadcast.</>,
              "Networks can be slow, congested, paused or reorganised. Settlement can be delayed or fail for reasons outside our control.",
              "Network fees are yours. They are paid from the coins or fee balance in your trading pocket, and we do not subsidise or refund them unless we say so.",
              "If settlement fails or is uncertain, Seeds may retry, resend the same payment, cancel the trade, or freeze it and open a review. A review can take time, and its result is not guaranteed to be the one you want.",
            ]}
          />
        </Sub>
        <Sub title="9.4 Errors">
          <p>
            If a trade happens because of an obvious error, a fault in Seeds, or a breach of these
            Terms, we may cancel it or correct our records. Where coins have already moved on a
            blockchain, we cannot move them back, and you agree to return coins you received in
            error when we ask.
          </p>
        </Sub>
        <Sub title="9.5 Records">
          <p>
            Our records of orders, trades and confirmations, together with the blockchains
            themselves, are the evidence of what happened, unless there is a clear mistake. You
            should check your activity regularly and tell us promptly about anything you do not
            recognise.
          </p>
        </Sub>
      </Section>

      <Section id="p2p" n={10} title="P2P marketplace">
        <Sub title="10.1 A deal between members">
          <p>
            On the P2P marketplace, members agree to trade coins for regular money directly with
            each other. The contract is between the buyer and the seller. Seeds provides the
            listings, the trade room, alerts and dispute help. Seeds is not a party to the deal, is
            not a payment processor or money transmitter for it, and never receives, holds or sends
            the regular-money payment.
          </p>
        </Sub>
        <Sub title="10.2 Reserved, not escrowed">
          <p>
            When a P2P trade opens, Seeds reserves the seller’s coins against the live balance of
            the seller’s trading pocket and watches the blockchain. This is not escrow. Seeds does
            not take possession of the coins, and a seller who controls their own wallet can still
            move them. Seeds flags trades where that happens but cannot always prevent it.
          </p>
        </Sub>
        <Sub title="10.3 Your duties as a P2P trader">
          <List
            items={[
              "Only offer coins you have, and only promise payment you can and will make.",
              "Pay from, and receive into, an account in your own name unless the offer clearly says otherwise.",
              "Sellers must confirm money has really arrived in their bank or app before releasing coins. Screenshots are not proof.",
              "Do not reverse, charge back or dispute a payment you made for coins you received.",
              "Keep all messages, payment details and receipts inside the trade room. What is not there may not be considered in a dispute.",
              "Follow the rules of the bank or payment app you use. Many restrict crypto trades, and that risk is yours.",
              "If you ask for coins to be delivered to an address outside Seeds, you are responsible for that address being correct and yours to use.",
            ]}
          />
        </Sub>
        <Sub title="10.4 Disputes between members">
          <p>
            Either side can open a dispute. Experienced members may review the trade room and vote
            as a community jury, and Seeds staff make the final ruling based on the evidence
            available. You agree to be bound by that ruling for the purposes of the trade on Seeds.
            Rulings can be wrong, and Seeds cannot force a bank, a payment app or another member to
            pay you. A ruling does not stop you pursuing the other member directly.
          </p>
          <p>
            A normal release always needs the seller’s own approval. If a recorded Seeds technical
            failure prevents that release during a dispute, one Seeds admin may enter a fresh
            authenticator code and authorize an emergency release without the seller’s approval. It
            can send only the exact reserved amount to the buyer address saved when the trade
            opened. Seeds records the admin and tells both sides. An ordinary payment disagreement
            or an unresponsive seller does not qualify for this emergency bypass.
          </p>
        </Sub>
        <Sub title="10.5 Reputation and listings">
          <p>
            Seller records, scores, badges and “funds verified” labels are information, not a
            guarantee of anyone’s honesty or ability to pay. We may hide, limit or remove any offer
            or trader.
          </p>
        </Sub>
      </Section>

      <Section id="swaps" n={11} title="Swaps, bridges and outside networks">
        <p>
          Swaps, bridges and pool trades are carried out by outside networks and services that
          Seeds does not own or control, such as THORChain, Maya, LI.FI, Circle’s cross-chain
          transfer service, Relay and decentralised exchanges such as Uniswap, PancakeSwap and
          PulseX. Seeds builds the route and, with your approval, sends the payments from your
          trading pocket.
        </p>
        <List
          items={[
            "A quote is an estimate, not a promise. The amount you receive can be lower because of price movement, network fees and the outside service’s own fees.",
            "Some routes take more than one step. Each step is a separate payment that can succeed or fail on its own, and you may be left holding an in-between coin.",
            "Outside networks can pause a coin, halt entirely, be attacked, or refund a swap in the original coin after a delay and minus fees.",
            "Your use of an outside service is also subject to that service’s own terms, which are between you and it.",
            "Seeds is not responsible for the acts, failures, fees or losses of any outside network or service.",
          ]}
        />
      </Section>

      <Section id="transfers" n={12} title="Deposits, withdrawals and sends">
        <List
          items={[
            "A deposit is a payment you make to your own trading pocket. Seeds counts coins only once they are confirmed on their network; coins shown as arriving cannot be traded or sent.",
            "Send only coins and networks that Seeds shows as supported for that address. Coins sent on the wrong network, to the wrong address, or of an unsupported type may be lost for good.",
            "Where Seeds sends coins for you to an outside address, it sends to the address you entered, after the confirmations shown. You are responsible for that address.",
            "Withdrawals and sends may be subject to limits, waiting periods, extra confirmations and security reviews, and may be delayed, held or refused to protect you, other members or Seeds, or where the law requires.",
            "Seeds does not pay interest or any return on coins in your trading pocket.",
          ]}
        />
      </Section>

      <Section id="automation" n={13} title="Seeds AI and automated tools">
        <p>
          Seeds AI and other automated tools place orders according to rules and limits you choose.
          They do not predict the market, they are not a managed investment service, and they can
          lose money exactly as instructed. By switching one on, you authorise Seeds to place the
          resulting orders for you, including with a single approval where you have chosen that.
          Text produced by an AI tool can be wrong or incomplete and is not advice. You are
          responsible for reviewing your settings and for every order they produce, and you can
          switch a tool off at any time. Orders already placed remain binding.
        </p>
      </Section>

      <Section id="api" n={14} title="API, bots and integrations">
        <List
          items={[
            "You are responsible for every action taken with your API keys and by any bot, script or software you connect.",
            "Keep API secrets private, give each key only the permissions it needs, and delete keys you no longer use.",
            "Respect the rate limits and technical rules in the API documentation. We may throttle, suspend or revoke access at any time.",
            "Public market and marketplace data may be displayed by others with clear attribution to Seeds. It is provided as is and may be delayed, incomplete or wrong.",
            "If you build a product on Seeds, you are responsible for your own users, your own legal compliance and your own terms. You must not suggest that Seeds endorses, operates or guarantees your product, or that Seeds has verified your users.",
            "You must not use the API to overload Seeds, to copy the service, or to do anything these Terms forbid.",
          ]}
        />
      </Section>

      <Section id="fees" n={15} title="Fees and taxes">
        <Sub title="15.1 Fees">
          <List
            items={[
              "Seeds does not charge members a fee for trades on the exchange, for deposits or for withdrawals, and takes no cut of P2P deals.",
              "Blockchain network fees, and the fees of outside networks, bridges, pools and payment services, apply and are yours to pay. They are set by those networks and services, not by Seeds.",
              "Coin teams pay listing fees, and classes and some other services have their own prices. The price is shown before you pay.",
              "Any fee Seeds charges is shown before you confirm. We may introduce or change fees for the future by updating Seeds; a change does not affect an order you have already confirmed.",
              "Payments to Seeds are final and non-refundable unless the terms shown at the time of payment, or the law, say otherwise.",
            ]}
          />
        </Sub>
        <Sub title="15.2 Taxes">
          <p>
            You alone are responsible for working out, reporting and paying any taxes that apply to
            your trades, swaps, payments, rewards and prizes. Seeds does not give tax advice and
            does not promise to provide tax documents. Where the law requires, we may collect
            information from you and report to tax authorities.
          </p>
        </Sub>
      </Section>

      <Section id="programs" n={16} title="Classes, competitions and rewards">
        <Sub title="16.1 Classes">
          <p>
            To the Moon and other classes are education only. They do not promise any profit,
            income or result, and nothing said in a class is advice. The price, what is included,
            how any deposit is returned and any refund terms are shown at registration and form
            Additional Terms. A seat belongs to the sign-in that paid for it.
          </p>
        </Sub>
        <Sub title="16.2 Competitions and promotions">
          <p>
            Each competition or promotion has its own posted rules, which are Additional Terms.
            Taking part is optional. Prizes are provided by whoever the rules say, which may be a
            coin team rather than Seeds. We may disqualify anyone who breaks these Terms or the
            rules, manipulates results, or uses more than one account, and we may change, pause or
            cancel a competition where fairness, security or the law requires. Competitions are
            void where prohibited.
          </p>
        </Sub>
        <Sub title="16.3 Referrals and rewards">
          <p>
            Referral links, rewards, gifts and partner arrangements are offered at our discretion,
            carry no cash value unless we say so, and may be changed or ended at any time. Rewards
            obtained through fake accounts, self-referral, spam or misleading claims may be
            withheld or reversed. If you promote Seeds, you must be truthful, disclose your
            relationship with us where the law requires, and never promise profits.
          </p>
        </Sub>
      </Section>

      <Section id="listings" n={17} title="Coin listings and sponsored content">
        <List
          items={[
            "Listing a coin is not an endorsement, a recommendation, or a statement about its value, legality, safety or future. Seeds is not the issuer of any coin it lists.",
            "Coin teams may pay to be listed. A paid listing does not buy a ranking, a price or a place in any automated plan.",
            "We may refuse, pause, limit or remove a coin or market at any time. If a market closes, open orders in it are cancelled and your coins remain in your wallet.",
            "Coin information on Seeds comes from coin teams and outside sources. It may be out of date or wrong.",
            "Sponsored placements are labelled. We are not responsible for an advertiser’s product, claims or website.",
            "Networks can fork, airdrop, rename or replace a coin. Seeds decides whether and how to support any such event and has no duty to support it.",
          ]}
        />
      </Section>

      <Section id="conduct" n={18} title="Prohibited conduct">
        <p>You must not, and must not help anyone else to:</p>
        <List
          items={[
            <><B>Break the law</B> — use Seeds for money laundering, terrorist financing, fraud, tax evasion, sanctions evasion, or to deal in the proceeds of crime or stolen coins.</>,
            <><B>Manipulate markets</B> — wash trade, trade with yourself, spoof, layer, pump and dump, front-run, place orders you do not intend to honour, or otherwise create a false picture of price, supply or demand.</>,
            <><B>Deceive</B> — give false information, impersonate anyone, fake a payment or receipt, or misrepresent your connection to Seeds.</>,
            <><B>Abuse the P2P marketplace</B> — take a trade off Seeds to avoid its protections, reverse a payment after receiving coins, or pressure or threaten another member.</>,
            <><B>Evade limits</B> — use multiple accounts, borrowed accounts, VPNs or any other method to get around a restriction, limit, block or closure.</>,
            <><B>Attack the service</B> — probe, scan or test it without our written permission, bypass security or rate limits, introduce malware, overload it, or interfere with other members’ use.</>,
            <><B>Exploit faults</B> — take advantage of a bug, pricing error or outage instead of reporting it to us.</>,
            <><B>Misuse data</B> — scrape or harvest members’ personal information, or use Seeds data to build a competing service, beyond what the API documentation allows.</>,
            <><B>Copy or reverse engineer</B> the parts of Seeds that are not published as open source, or remove any notice of ownership.</>,
            <><B>Harm others</B> — post or send content that is unlawful, abusive, hateful, sexually explicit, defamatory, or that infringes someone else’s rights or privacy.</>,
            <><B>Spam</B> — send unsolicited promotions through trade rooms, chats or any Seeds channel.</>,
            <><B>Trade for someone else</B> without our written agreement, or offer Seeds as your own service.</>,
          ]}
        />
        <p>
          If you find a security weakness, report it to us privately and give us reasonable time to
          fix it before telling anyone else.
        </p>
      </Section>

      <Section id="enforcement" n={19} title="Suspension and restrictions">
        <p>
          We may, at our discretion and with or without notice, refuse or cancel orders, pause
          trading or settlement, hold or refuse a withdrawal, limit features, hide offers, withhold
          rewards or prizes, suspend your account, or close it, where we reasonably believe that:
        </p>
        <List
          items={[
            "you have broken these Terms or any Additional Terms;",
            "your account, wallet or a payment has been compromised or is being used for fraud;",
            "it is needed to protect you, other members, Seeds or a third party from loss or harm;",
            "a law, court, regulator, law-enforcement body or one of our partners requires it;",
            "there is a security incident, a network problem or a fault in Seeds.",
          ]}
        />
        <p>
          We may ask you for information to resolve a concern, and you agree to provide it
          promptly. We may share information with authorities and with partners where the law
          allows or requires, as described in the Privacy Policy. Where we are legally able to, we
          will tell you what we have done.
        </p>
        <p>
          Restricting or closing your account does not give Seeds your coins. Coins in a wallet you
          control stay in your control, subject to any trade still being settled, any hold the law
          requires, and anything you owe under these Terms.
        </p>
      </Section>

      <Section id="ip" n={20} title="Ownership, licence and your content">
        <Sub title="20.1 What belongs to Seeds">
          <p>
            Seeds, its name, logo, design, text, data compilations and software belong to us or our
            licensors and are protected by law. Code that we publish under an open-source licence
            is governed by that licence. Everything else is reserved. You may not use the Seeds
            name or logo without our written permission, except as our brand guidelines allow.
          </p>
        </Sub>
        <Sub title="20.2 Your licence to use Seeds">
          <p>
            While you follow these Terms, we give you a personal, limited, non-exclusive,
            non-transferable licence, which we can withdraw, to use Seeds for its intended purpose.
          </p>
        </Sub>
        <Sub title="20.3 Your content">
          <p>
            You keep ownership of what you post or send through Seeds, such as P2P offers, trade
            room messages, receipts, profile details, class chat and bug reports. You give us a
            worldwide, royalty-free licence to store, display, review and use that content to run
            Seeds, resolve disputes, keep the service safe and meet legal duties. You confirm you
            have the right to share it. We may remove any content at any time.
          </p>
        </Sub>
        <Sub title="20.4 Feedback">
          <p>
            If you send us ideas or suggestions, we may use them freely and without owing you
            anything.
          </p>
        </Sub>
      </Section>

      <Section id="third-parties" n={21} title="Third-party services">
        <p>
          Seeds depends on and links to services it does not operate, including Honest.Money,
          wallets, blockchains, swap and bridge networks, payment and checkout providers, hosting,
          email, Telegram and data sources. They have their own terms and privacy practices. We do
          not control them, do not endorse them, and are not responsible for their availability,
          security, accuracy, fees or conduct. If one of them fails, parts of Seeds may stop
          working. Your dealings with them are between you and them.
        </p>
      </Section>

      <Section id="advice" n={22} title="No advice, no fiduciary duty">
        <List
          items={[
            "Nothing on Seeds — pages, prices, charts, statistics, coin pages, rankings, AI output, emails, alerts, chats, classes or anything our team says — is financial, investment, legal, accounting or tax advice, or a recommendation to buy, sell or hold anything.",
            "All orders are unsolicited and your own. We do not assess whether any coin, trade or strategy is suitable for you.",
            "Seeds is not your broker, agent, adviser, trustee or fiduciary. To the fullest extent the law allows, we owe you only the duties written in these Terms.",
            "Seeds is not a bank, and coins in your wallet are not deposits. They are not protected by any deposit-insurance or investor-protection scheme.",
            "Seeds does not claim to be registered or licensed with any financial regulator as an exchange, broker, dealer, adviser or money transmitter. If that matters to you or is required where you live, do not use Seeds.",
          ]}
        />
      </Section>

      <Section id="risk" n={23} title="Risks you accept">
        <p>
          Trading crypto is risky and you can lose everything you put in. The{" "}
          <Link to="/risk" className={linkCls}>Risk Disclosure</Link> forms part of these Terms and
          describes the risks we know about, including price swings, thin markets, stablecoins
          losing their value, network failures, lost keys, software faults, hacking, P2P payment
          reversals, outside networks, changing laws and the possibility that Seeds stops
          operating. By using Seeds you confirm that you have read it, that you understand these
          risks, that you have the knowledge to use crypto, and that you accept the risks
          yourself. Do not trade with money you cannot afford to lose.
        </p>
      </Section>

      <Section id="warranty" n={24} title="Disclaimers">
        <Callout>
          <B>Seeds is provided “as is” and “as available”, and you use it at your own risk.</B>
        </Callout>
        <p>To the fullest extent the law allows, we give no warranty or promise of any kind, whether express, implied or required by statute, including any warranty:</p>
        <List
          items={[
            "of merchantability, satisfactory quality, fitness for a particular purpose, title or non-infringement;",
            "that Seeds will be uninterrupted, timely, secure or free of errors, bugs or harmful code;",
            "that any price, balance, confirmation, statistic, score, quote or other information is accurate, complete or current;",
            "that any order will be matched, any trade settled, or any payment confirmed, at any price or within any time;",
            "about any coin, network, wallet, counterparty, advertiser or third-party service.",
          ]}
        />
        <p>
          Security reviews, audits and published code reduce risk but are not a guarantee. Nothing
          we say or write, anywhere, creates a warranty that is not written in these Terms. Some
          places do not allow certain warranties to be excluded, so some of the above may not apply
          to you; in that case it applies as far as the law permits.
        </p>
      </Section>

      <Section id="liability" n={25} title="Limits on our liability">
        <Sub title="25.1 What we are not liable for">
          <p>
            To the fullest extent the law allows, Seeds and its owners, officers, staff,
            contractors, affiliates and licensors (the “Seeds Parties”) are not liable, under any
            legal theory, for:
          </p>
          <List
            items={[
              "indirect, incidental, special, consequential, exemplary or punitive loss;",
              "lost profits, lost revenue, lost opportunity, lost savings, lost data or loss of goodwill;",
              "the value of any coin, or any change in it;",
              "lost, stolen or forgotten recovery phrases, keys, devices or passwords, or anything done by someone who obtained them;",
              "payments sent to a wrong address or on a wrong network, or that cannot be reversed;",
              "the conduct of another member, including a P2P counterparty who does not pay, does not release, or reverses a payment;",
              "the acts, faults, pauses, fees, attacks or failures of any blockchain, wallet, network, bridge, pool, bank, payment app or other third-party service;",
              "delays, outages, maintenance, bugs, hacking or unauthorised access, except to the extent caused by our own fraud or wilful misconduct;",
              "anything we do or do not do in order to follow the law, a court order or a regulator’s request;",
              "events outside our reasonable control.",
            ]}
          />
        </Sub>
        <Sub title="25.2 Cap">
          <p>
            To the fullest extent the law allows, the total liability of the Seeds Parties to you
            for everything connected with Seeds or these Terms is limited to the greater of (a) the
            fees you paid to Seeds in the twelve months before the event giving rise to the claim,
            and (b) one hundred US dollars (US$100).
          </p>
        </Sub>
        <Sub title="25.3 What this does not limit">
          <p>
            Nothing in these Terms limits liability that cannot be limited by law, such as
            liability for fraud. If you are a consumer, you may have rights under the law of the
            place where you live that these Terms cannot take away, and these Terms do not affect
            them. These limits apply even if a remedy fails of its purpose, and they are a basic
            part of the bargain between you and us: Seeds could not be offered without them.
          </p>
        </Sub>
      </Section>

      <Section id="indemnity" n={26} title="Indemnity and release">
        <Sub title="26.1 You will cover our losses">
          <p>
            You agree to defend, indemnify and hold harmless the Seeds Parties from any claim,
            demand, loss, damage, fine, cost or expense, including reasonable legal fees, arising
            from: your use of Seeds; your breach of these Terms or of any law; your orders, trades,
            P2P deals, content, bots or integrations; a dispute between you and another member or
            any third party; or use of your account by anyone else. We may take over the defence of
            any such claim, and you agree to cooperate and not to settle it without our written
            consent.
          </p>
        </Sub>
        <Sub title="26.2 Disputes with other members">
          <p>
            If you have a dispute with another member or a third party, you release the Seeds
            Parties from every claim and loss, known or unknown, arising from that dispute, to the
            fullest extent the law allows. If a law limits a release of claims you do not yet know
            about, you waive that protection to the extent you are able to.
          </p>
        </Sub>
      </Section>

      <Section id="disputes" n={27} title="Disputes with Seeds, arbitration and governing law">
        <Callout tone="primary">
          <B>Please read this section carefully.</B> It requires most disputes between you and
          Seeds to be decided by binding individual arbitration instead of in court, and it
          includes a waiver of class actions and jury trials.
        </Callout>
        <Sub title="27.1 Talk to us first">
          <p>
            Most concerns can be settled quickly. Before starting any formal claim, you agree to
            send us a written description of the problem and what you want, at the address in
            section 32, and to work with us in good faith for at least 60 days to resolve it. We
            will do the same before bringing a claim against you, using the email on your account.
          </p>
        </Sub>
        <Sub title="27.2 Binding arbitration">
          <p>
            If we cannot resolve it that way, you and Seeds agree that any dispute, claim or
            controversy connected with Seeds or these Terms, including whether a claim must be
            arbitrated at all, will be decided finally and only by binding arbitration before a
            single neutral arbitrator, and not in court. The arbitration will be administered by
            the American Arbitration Association under its Consumer Arbitration Rules in force
            when the claim is filed. The Federal Arbitration Act governs this agreement to
            arbitrate.
          </p>
          <List
            items={[
              "The arbitrator can award an individual the same remedies a court could, and must follow these Terms.",
              "The arbitration is seated in Texas. Hearings may be held by video or phone, or decided on written submissions, where the rules allow.",
              "Filing, administration and arbitrator fees are shared as the rules provide. Each side pays its own lawyers unless the arbitrator awards otherwise under the law.",
              "The arbitration and its outcome are confidential, except as needed to enforce an award or as the law requires.",
              "Judgment on the arbitrator’s award may be entered in any court with jurisdiction.",
            ]}
          />
        </Sub>
        <Sub title="27.3 Exceptions">
          <List
            items={[
              "Either side may bring an individual claim in a small claims court instead, if the claim qualifies.",
              "Either side may ask a court for urgent relief to protect its security, property or confidential information.",
              "Disputes between members on the P2P marketplace are handled as described in section 10, not under this section.",
            ]}
          />
        </Sub>
        <Sub title="27.4 Individual claims only">
          <p>
            To the fullest extent the law allows, you and Seeds each agree to bring claims only on
            an individual basis, and not as a plaintiff or member of any class, collective,
            consolidated or representative action. The arbitrator may not join the claims of more
            than one person or preside over any class or representative proceeding. If this
            paragraph is found unenforceable for a particular claim, that claim alone will be
            decided in court under section 27.7 and the rest will stay in arbitration.
          </p>
        </Sub>
        <Sub title="27.5 No jury trial">
          <p>
            To the fullest extent the law allows, you and Seeds each give up the right to a trial
            by jury in any dispute connected with Seeds or these Terms.
          </p>
        </Sub>
        <Sub title="27.6 Your right to opt out">
          <p>
            You may opt out of arbitration by emailing the address in section 32 within 30 days of
            first accepting these Terms, from the email on your account, saying that you opt out.
            Opting out does not affect any other part of these Terms.
          </p>
        </Sub>
        <Sub title="27.7 Governing law and courts">
          <p>
            These Terms, and any dispute connected with Seeds or these Terms, are governed by the
            laws of the State of Texas, without regard to its rules on conflicts of law. Where a
            claim is allowed to go to court, and subject to any right you have as a consumer to
            bring a claim where you live, the state and federal courts located in Texas have
            exclusive jurisdiction, and you and Seeds each agree to their jurisdiction.
          </p>
        </Sub>
      </Section>

      <Section id="termination" n={28} title="Closing your account and ending these Terms">
        <List
          items={[
            "You may stop using Seeds at any time, and you can close your account from Account → Security. Closing may be refused while a trade, swap, P2P deal or withdrawal is still in progress.",
            "Closing cancels your open orders, removes your wallet links and the keys Seeds held for them, and ends your API keys. It does not touch the coins in your wallet.",
            "We may suspend or end your access as described in section 19, or stop offering Seeds altogether.",
            "We keep records of past activity where security, disputes or the law require, as described in the Privacy Policy.",
            "Ending these Terms does not cancel trades already matched, payments already sent, or amounts already owed.",
          ]}
        />
        <p>
          The sections that by their nature should continue after these Terms end do continue,
          including sections 9.3 to 9.5, 15, 18 and 20 to 31.
        </p>
      </Section>

      <Section id="changes" n={29} title="Changes to these Terms">
        <p>
          We may change these Terms as Seeds, the law or our partners’ requirements change. When we
          do, we will post the new version here and change the date at the top. If a change is
          significant, we will tell signed-in members by email or on the site before it takes
          effect, unless the change is needed urgently for security or legal reasons. Changes apply
          from the date they take effect and do not apply to disputes that had already been raised
          with us in writing. If you keep using Seeds after a change takes effect, you accept the
          new Terms. If you do not agree, stop using Seeds and close your account.
        </p>
      </Section>

      <Section id="notices" n={30} title="Notices and electronic communications">
        <p>
          You agree that we may give you notices, disclosures, records and other communications
          electronically: by email to the address on your account, by a message or banner inside
          Seeds, by Telegram if you have connected it, or by posting on this site. Electronic
          communications have the same legal effect as paper ones. A notice is treated as received
          when it is sent or posted. Keep your contact details up to date; we are not responsible
          for notices you miss because they are not. Service messages about your account, security
          and trades are part of the service and cannot be switched off while you have an account.
        </p>
      </Section>

      <Section id="general" n={31} title="General terms">
        <List
          items={[
            <><B>Whole agreement.</B> These Terms, with the documents listed in section 2.3, are the entire agreement between you and Seeds about Seeds and replace anything said or agreed before.</>,
            <><B>If part is invalid.</B> If a court finds any part of these Terms unenforceable, that part is changed as little as needed to make it enforceable, and the rest stays in force.</>,
            <><B>No waiver.</B> If we do not enforce a right straight away, we have not given it up.</>,
            <><B>Transfer.</B> You may not transfer your rights or duties under these Terms without our written consent. We may transfer ours, including to a new owner or operator of Seeds, and will tell you if we do.</>,
            <><B>No partnership.</B> Nothing in these Terms makes you and Seeds partners, joint venturers, or agent and principal.</>,
            <><B>Third parties.</B> Only you and the Seeds Parties have rights under these Terms.</>,
            <><B>Events outside our control.</B> We are not responsible for failing to do something because of an event beyond our reasonable control, such as a network failure or attack, an outage at a provider, a change in law, an act of government, war, natural disaster or loss of power or internet.</>,
            <><B>Language.</B> These Terms are written in English. If a translation differs, the English version applies.</>,
            <><B>Headings and examples.</B> Headings and the Key points are for convenience only. “Including” means “including without limitation”.</>,
          ]}
        />
      </Section>

      <Section id="contact" n={32} title="Contact">
        <p>
          Questions about these Terms, formal notices and dispute letters under section 27 can be
          sent to{" "}
          <a href="mailto:support@honest.money" className={linkCls}>
            support@honest.money
          </a>
          . For everyday help, use the help button at the bottom of any page or visit the{" "}
          <Link to="/help" className={linkCls}>Help Center</Link>. To learn why Seeds works the way
          it does, read the <Link to="/manifesto" className={linkCls}>Manifesto</Link>.
        </p>
      </Section>
    </DocLayout>
  );
}
