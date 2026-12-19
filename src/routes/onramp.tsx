import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowDown, ArrowRight, ArrowUpRight, Check, CircleSlash, Code2, Wallet } from "lucide-react";
import { PAYMENT_METHODS } from "@/lib/p2p-config";

const title = "Fintech Has Failed You — The Seeds Onramp";
const description = "Your buyer wants to pay. You want to get paid. Build a different connection: peer-to-peer TSD buying and wallet-to-wallet value with Seeds.";

export const Route = createFileRoute("/onramp")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: OnrampPage,
});

const barriers = [
  ["01", "The bank says no.", "Your customer has the money. Your product has a buyer. But an issuer, a bank eligibility rule or a risk check can stop the purchase before the crypto ever arrives."],
  ["02", "The processor says not you.", "A lawful business is not automatically a supported business. Industry restrictions, geography and additional approval requirements decide who gets a place at the checkout."],
  ["03", "The onramp adds another gate.", "Calling it a crypto onramp does not remove the fiat rails underneath it. Funding methods, purchase limits, identity checks and supported networks still shape the journey."],
  ["04", "The customer walks away.", "Every retry, new account and unexplained refusal asks the buyer to work harder to give you their money. A beautiful checkout is not a connection if it cannot complete the exchange."],
];

const industries = [
  { title: "Cannabis & CBD", body: "Legal in a customer's jurisdiction does not mean supported by their payment processor. Cannabis-related products appear in Stripe's prohibited-business categories; some CBD activity has separate, location-specific rules." },
  { title: "Adult businesses & creators", body: "Adult content and services face explicit processor prohibitions. Creators can have willing customers and still lack a supported way to collect their payments." },
  { title: "Gaming & prize platforms", body: "Gambling and many games with cash or material prizes fall under prohibited categories. The payment policy can be broader than a founder's idea of what counts as gambling." },
  { title: "Fundraising & financial services", body: "Crowdfunding, some fundraising models and financial services may require additional review or approval. A good cause or useful product does not make acceptance automatic." },
];

const steps = [
  { title: "Find a real seller.", body: "Your app shows TSD offers from Seeds: payment methods, price, trade range and the seller's record. Your customer chooses the deal that works for them." },
  { title: "Pay on agreed terms.", body: "The buyer opens the trade on Seeds and pays the seller using the method in the offer. The seller checks the actual payment—not just a screenshot—and approves release." },
  { title: "Receive TSD in a wallet.", body: "TSD is sent on the TEXITcoin blockchain. A supported outside-wallet flow lets the buyer confirm their own TSD receiving address instead of using a Seeds trading pocket." },
  { title: "Pay you in real value.", body: "With TSD in their wallet, your customer can pay your compatible TSD address. Your checkout verifies the amount, destination and blockchain confirmations before delivering the product." },
];

const faqs = [
  ["Is this another card processor?", "No. Seeds connects buyers and sellers for a peer-to-peer coin purchase. The buyer pays the seller by an agreed method; Seeds does not charge their card or collect their bank payment. Your merchant checkout is a separate wallet payment."],
  ["Can customers use hundreds of payment methods?", "That is the vision for a broad peer-to-peer network, not today's Seeds inventory. The current marketplace lists Zelle, Venmo, Cash App, PayPal, ACH bank transfer, wire transfer and cash in person. Actual availability depends on active sellers and their terms."],
  ["Does this mean banks can never block a payment?", "No. A bank-funded payment can still be refused, delayed or reversed. P2P gives buyers a choice of counterparties and supported methods; it does not rewrite a bank's rules. Cash in person is a different option where a seller offers it."],
  ["Is there a separate Seeds login?", "Today, browsing offers is public, but opening a trade requires a Seeds sign-in. Approved connected-app buyer access without another login is being prepared; it is not live yet. Do not promise it to your customers until the integration is cleared and tested."],
  ["Is TSD guaranteed to hold its value?", "No guarantee is made here. TSD is an issuer-managed asset on the TEXITcoin Omni layer, not a bank deposit. Understand its issuer and asset risks before accepting it. Blockchain verification proves a transfer; it does not prove an asset's backing or future value."],
  ["Does a crypto checkout make every business eligible?", "No. Laws, sanctions, licenses and payment-service terms still apply. This is a pitch for lawful commerce with a different settlement model—not a way to disguise a transaction or evade restrictions."],
];

function OnrampPage() {
  return (
    <div className="mx-auto max-w-7xl px-5 pb-20">
      <section className="relative border-b border-border pt-12 pb-14 sm:pt-20 sm:pb-20">
        <div className="flex flex-wrap items-center justify-between gap-4 font-mono text-xs uppercase tracking-widest text-muted-foreground">
          <span>Seeds / The onramp manifesto</span>
          <span>For builders. For businesses. For people.</span>
        </div>
        <h1 className="mt-12 max-w-5xl text-[clamp(3.5rem,9.7vw,8.5rem)] leading-[0.94] font-extrabold tracking-[-0.065em]">
          <span className="text-destructive">FINTECH</span> HAS<br /><span className="text-destructive">FAILED</span> YOU<span className="text-primary">.</span>
        </h1>
        <div className="mt-10 grid gap-8 md:grid-cols-[1.2fr_1fr] md:items-end">
          <p className="max-w-2xl text-xl leading-relaxed sm:text-2xl">Your buyer wants to pay.<br />You want to get paid.<br /><span className="text-destructive">Why is someone else deciding if you can trade?</span></p>
          <div className="space-y-5">
            <p className="max-w-md text-muted-foreground leading-relaxed">The next generation of payments should connect two people—not introduce another institution between them. Build your onramp around value that can actually move.</p>
            <Link to="/api" hash="p2p" className="seed-btn w-auto">Build with Seeds <ArrowUpRight className="size-4" aria-hidden="true" /></Link>
          </div>
        </div>
        <a href="#broken-connection" className="mt-12 inline-flex min-h-11 items-center gap-3 text-xs font-mono uppercase tracking-widest text-muted-foreground hover:text-foreground">Follow the money <ArrowDown className="size-4" aria-hidden="true" /></a>
      </section>

      <section id="broken-connection" className="scroll-mt-24 py-16 sm:py-24">
        <p className="label-caps text-destructive">01 / The broken connection</p>
        <h2 className="mt-4 max-w-3xl text-4xl font-bold leading-tight sm:text-5xl">Two willing people.<br /><span className="text-destructive">Too many permission slips.</span></h2>
        <p className="mt-6 max-w-2xl text-lg text-muted-foreground leading-relaxed">We have spent years making payments look easier. Saved cards. One-click checkout. A crypto button next to the bank button. But underneath the interface, the same question remains: will the institutions in the middle allow it?</p>
        <div className="mt-10 grid gap-3 sm:grid-cols-3" aria-label="The payment bottleneck">
          <div className="border border-border rounded-xl p-6"><p className="label-caps">The buyer</p><p className="mt-2 text-xl font-bold">“I want to pay.”</p></div>
          <div className="border border-destructive/40 bg-destructive/5 rounded-xl p-6"><p className="flex items-center gap-2 text-sm text-destructive"><CircleSlash className="size-4" aria-hidden="true" /> The gatekeeper</p><p className="mt-2 text-xl font-bold text-destructive">“Not this time.”</p></div>
          <div className="border border-border rounded-xl p-6"><p className="label-caps">The business</p><p className="mt-2 text-xl font-bold text-destructive">“There goes the sale.”</p></div>
        </div>
        <div className="mt-12 divide-y divide-border border-y border-border">
          {barriers.map(([number, heading, body]) => <div key={number} className="grid gap-4 py-8 md:grid-cols-[3rem_1fr_1.3fr]"><span className="font-mono text-sm text-destructive">{number}</span><h3 className="text-2xl font-bold text-destructive">{heading}</h3><p className="text-muted-foreground leading-relaxed">{body}</p></div>)}
        </div>
        <p className="mt-5 text-sm text-muted-foreground">These are documented failure modes, not a diagnosis of any particular purchase. <a href="https://docs.stripe.com/crypto/onramp/embedded-components-error-codes" target="_blank" rel="noreferrer" className="underline underline-offset-4">Stripe's onramp error codes</a> include bank-institution blocks; its <a href="https://docs.stripe.com/crypto/onramp/embedded-components-error-handling-guide" target="_blank" rel="noreferrer" className="underline underline-offset-4">error-handling guide</a> also describes compliance and risk blocks.</p>
      </section>

      <section className="dark rounded-2xl bg-studio text-studio-foreground p-7 sm:p-12">
        <p className="font-mono text-xs uppercase tracking-widest text-studio-muted">02 / The moment it got personal</p>
        <div className="mt-7 grid gap-8 lg:grid-cols-[1.1fr_1fr]">
          <h2 className="text-4xl font-bold leading-tight sm:text-5xl">We added a crypto onramp.<br /><span className="text-destructive">The first purchase failed.</span></h2>
          <div className="space-y-5 text-lg leading-relaxed text-studio-muted">
            <p>We integrated Stripe's crypto onramp into Nectar Give Wallet. Our founder reports that the very first transaction failed. A new interface. A familiar dead end.</p>
            <p className="text-studio-foreground font-semibold"><span className="text-destructive">Blocked by the bank? A provider risk decision?</span> Why should a willing buyer have to untangle the machinery just to exchange value?</p>
            <p className="text-base">The exact cause of that purchase has not been independently established here. One failure does not prove that every Stripe purchase fails. It does reveal the design question we refuse to ignore: why does a crypto purchase still depend on so many permissions?</p>
          </div>
        </div>
      </section>

      <section className="py-16 sm:py-24">
        <p className="label-caps text-destructive">03 / “High risk” is somebody else's label</p>
        <h2 className="mt-4 max-w-4xl text-4xl font-bold leading-tight sm:text-5xl">Your customers exist.<br /><span className="text-destructive">Your payment options disappear.</span></h2>
        <p className="mt-6 max-w-3xl text-lg leading-relaxed text-muted-foreground">The problem is bigger than crypto. Whole categories of businesses encounter payment restrictions before the buyer and seller ever meet. These are policy examples—not claims that Seeds has already integrated merchants in each industry.</p>
        <div className="mt-10 grid gap-x-12 sm:grid-cols-2">{industries.map((industry) => <div key={industry.title} className="border-t border-border py-8"><h3 className="text-2xl font-bold">{industry.title}</h3><p className="mt-4 leading-relaxed text-muted-foreground">{industry.body}</p></div>)}</div>
        <p className="text-sm leading-relaxed text-muted-foreground">Source: <a href="https://stripe.com/legal/restricted-businesses" className="underline underline-offset-4" target="_blank" rel="noreferrer">Stripe's prohibited and restricted businesses policy</a>. Categories and regional exceptions differ. Lawful operation does not guarantee processor support—and a new payment route does not remove your legal obligations.</p>
      </section>

      <section className="border-y border-border py-14 sm:py-20">
        <p className="label-caps">04 / We already have another model</p>
        <h2 className="mt-6 max-w-4xl text-4xl font-bold leading-tight sm:text-6xl">Crypto was not invented<br /><span className="text-destructive">to ask the bank twice.</span></h2>
        <div className="mt-8 grid gap-8 md:grid-cols-2 text-lg leading-relaxed text-muted-foreground">
          <p>Nearly two decades after Bitcoin's arrival, the idea is still powerful: digital value, exchanged peer to peer, with a shared record that people can verify. Not a payment promise trapped inside somebody else's dashboard. An actual transfer between wallets.</p>
          <p>That does not make every asset safe or every transaction infallible. It changes what you can check. The destination. The amount. The transaction. The confirmations. <strong className="text-foreground">Proof of transfer, not “trust our status screen.”</strong></p>
        </div>
        <p className="mt-10 text-2xl font-semibold sm:text-3xl"><span className="text-destructive">We do not need another permission layer.</span><br /><span className="text-primary">We need to use the systems we already have.</span></p>
      </section>

      <section id="solution" className="scroll-mt-24 py-16 sm:py-24">
        <p className="label-caps">05 / The Seeds connection</p>
        <div className="mt-4 grid gap-6 md:grid-cols-[1.2fr_1fr] md:items-end"><h2 className="text-4xl font-bold leading-tight sm:text-5xl">Let people buy TSD.<br />Let TSD pay you.</h2><p className="text-lg leading-relaxed text-muted-foreground">Separate the purchase of value from the purchase of your product. Your customer gets TSD from a real seller. Then they send it to you from their own wallet.</p></div>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{steps.map((step, index) => <div key={step.title} className="rounded-xl border border-border bg-card p-6"><span className="font-mono text-sm text-primary">0{index + 1}</span><h3 className="mt-6 text-xl font-bold">{step.title}</h3><p className="mt-4 text-sm leading-relaxed text-muted-foreground">{step.body}</p></div>)}</div>
        <div className="mt-8 flex flex-wrap gap-2" aria-label="Current marketplace payment methods">{PAYMENT_METHODS.map((method) => <span key={method} className="rounded-full border border-border px-4 py-2 text-sm">{method}</span>)}</div>
        <p className="mt-4 text-sm text-muted-foreground">Methods shown are supported categories, not a promise of an available seller. Offers are priced in US dollars; seller limits, availability and payment-service terms apply.</p>
        <div className="mt-10 grid gap-6 border-t border-border pt-8 sm:grid-cols-3">
          <div><Check className="size-5 text-primary" aria-hidden="true" /><h3 className="mt-3 font-bold">No Seeds cut of the P2P deal.</h3><p className="mt-2 text-sm text-muted-foreground leading-relaxed">Seller pricing, payment-service charges and network fees still count. Compare the whole cost before buying.</p></div>
          <div><Wallet className="size-5 text-primary" aria-hidden="true" /><h3 className="mt-3 font-bold">Wallet-to-wallet settlement.</h3><p className="mt-2 text-sm text-muted-foreground leading-relaxed">TSD is an issuer-managed Omni asset on TEXITcoin. Confirmed transfers are on-chain; TSD is not a bank deposit.</p></div>
          <div><Code2 className="size-5 text-primary" aria-hidden="true" /><h3 className="mt-3 font-bold">A public starting point.</h3><p className="mt-2 text-sm text-muted-foreground leading-relaxed">Read offers and link buyers to Seeds today. Merchant checkout and payment verification belong in your own app.</p></div>
        </div>
      </section>

      <section className="rounded-2xl bg-secondary p-7 sm:p-12">
        <p className="label-caps">06 / For the people building the next checkout</p>
        <h2 className="mt-4 max-w-3xl text-4xl font-bold leading-tight sm:text-5xl">Your business. Your customers.<br />A better route to value.</h2>
        <p className="mt-6 max-w-3xl text-lg text-muted-foreground leading-relaxed">Building a wallet, a shop, a giving platform or a lawful business that conventional rails struggle to serve? Put TSD discovery where your customers already are. Show real offers. Make the handoff clear. Accept a wallet payment you can verify.</p>
        <ol className="mt-8 space-y-5">{[
          "Start with public TSD offers: show the seller's record, payment methods and actual trade range.",
          "Send the buyer to the selected Seeds offer. If you supply an outside TSD address, the buyer must confirm that it is theirs.",
          "Build your merchant checkout separately: verify the right asset, exact amount, destination and confirmations before fulfilling an order.",
        ].map((text, index) => <li key={text} className="flex gap-4 max-w-3xl"><span className="font-mono text-sm text-primary shrink-0 pt-1">0{index + 1}</span><p className="leading-relaxed">{text}</p></li>)}</ol>
        <div className="mt-9 flex flex-wrap items-center gap-5"><Link to="/api" hash="p2p" className="seed-btn w-auto">Read the integration guide <ArrowUpRight className="size-4" aria-hidden="true" /></Link><Link to="/p2p" search={{ asset: "TSD" }} className="inline-flex min-h-11 items-center gap-2 font-semibold hover:text-primary">Explore TSD sellers <ArrowRight className="size-4" aria-hidden="true" /></Link></div>
        <p className="mt-6 max-w-3xl text-sm text-muted-foreground leading-relaxed">Live today: public offer discovery and a Seeds-hosted trade with buyer sign-in. In preparation: approved connected-app buyer access without a separate Seeds login. This page does not enable that flow or promise a ready-made merchant payment gateway.</p>
      </section>

      <section className="py-16 sm:py-24">
        <p className="label-caps">07 / Open & honest means the hard answers, too</p>
        <h2 className="mt-4 text-4xl font-bold sm:text-5xl">No fine-print revolution.</h2>
        <div className="mt-8 divide-y divide-border border-y border-border">{faqs.map(([question, answer]) => <details key={question} className="group py-5"><summary className="cursor-pointer py-2 text-lg font-semibold marker:text-primary">{question}</summary><p className="mt-3 max-w-3xl pb-2 leading-relaxed text-muted-foreground">{answer}</p></details>)}</div>
        <p className="mt-6 max-w-3xl text-sm leading-relaxed text-muted-foreground">Fast and low-cost is a design goal, not a guaranteed duration or fee. The fiat payment, seller response and blockchain confirmations all take time. Fraud, disputes, outages and irreversible mistakes remain possible. Read the <Link to="/risk" className="underline underline-offset-4">risk disclosure</Link>, <Link to="/terms" className="underline underline-offset-4">terms</Link> and <Link to="/tsd" className="underline underline-offset-4">TSD overview</Link>.</p>
      </section>

      <section className="border-t-2 border-foreground pt-12 sm:pt-16">
        <p className="label-caps">The next move is yours</p>
        <h2 className="mt-6 max-w-5xl text-[clamp(2.8rem,7vw,6rem)] font-extrabold leading-[1.02] tracking-[-0.05em]"><span className="text-destructive">Stop messing around.</span><br />Get serious about value.<br /><span className="text-primary">NOW.</span></h2>
        <p className="mt-7 max-w-2xl text-xl text-muted-foreground leading-relaxed">Do not confuse a prettier payment button with a better system. Give your customers a route to value. Then let that value move.</p>
        <Link to="/api" hash="p2p" className="seed-btn mt-8 w-auto">Build your onramp with Seeds <ArrowUpRight className="size-4" aria-hidden="true" /></Link>
        <p className="mt-6 text-sm text-muted-foreground">Part of the <a href="https://honest.money" target="_blank" rel="noreferrer" className="underline underline-offset-4">Honest Money Ecosystem</a>. Digital. Decentralized. Peer to peer.</p>
      </section>
    </div>
  );
}