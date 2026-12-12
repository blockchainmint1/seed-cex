import type { ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeftRight, Check, ExternalLink, Network, ShieldCheck, X } from "lucide-react";

const description =
  "The Seeds working technical whitepaper: dedicated trading pockets, wallet-native onboarding, encrypted key storage, approval-bound signing, the planned TSD Bridge signing service, and direct on-chain settlement.";

export const Route = createFileRoute("/whitepaper")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Seeds Technical Whitepaper — Working Draft" },
      { name: "description", content: description },
      { property: "og:title", content: "Seeds Technical Whitepaper — Working Draft" },
      { property: "og:description", content: description },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex,nofollow,noarchive" },
    ],
  }),
  component: WhitepaperPage,
});

const toc = [
  ["abstract", "Abstract"],
  ["model", "The wallet-native exchange model"],
  ["pockets", "Trading pockets"],
  ["wallets", "Using a wallet you already have"],
  ["linking", "The link and hand-off protocol"],
  ["storage", "Key storage and protection"],
  ["signing", "Authorization and signing today"],
  ["bridge", "The TSD Bridge signing service"],
  ["settlement", "Order-book settlement"],
  ["recovery", "Revocation, withdrawal and recovery"],
  ["threats", "Threat model and honest limits"],
  ["verification", "Verification and standards"],
] as const;

function Status({
  children,
  tone = "live",
}: {
  children: ReactNode;
  tone?: "live" | "building" | "note";
}) {
  const classes =
    tone === "live"
      ? "border-primary/35 bg-primary/10 text-primary"
      : tone === "building"
        ? "border-warning/45 bg-warning/10 text-warning"
        : "border-border bg-surface text-muted-foreground";
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold tracking-[0.14em] uppercase ${classes}`}
    >
      {children}
    </span>
  );
}

function PaperSection({
  id,
  n,
  title,
  status,
  children,
}: {
  id: string;
  n: number;
  title: string;
  status?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-border pt-9">
      <div className="flex flex-wrap items-center gap-3">
        <p className="font-mono text-[11px] tracking-[0.24em] text-primary uppercase">
          Section {String(n).padStart(2, "0")}
        </p>
        {status}
      </div>
      <h2 className="mt-3 font-display text-2xl leading-tight font-semibold tracking-tight text-foreground sm:text-3xl">
        {title}
      </h2>
      <div className="mt-5 space-y-4 text-[15px] leading-7 text-muted-foreground sm:text-base sm:leading-8">
        {children}
      </div>
    </section>
  );
}

function Sub({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="pt-2">
      <h3 className="font-display text-lg font-semibold tracking-tight text-foreground">{title}</h3>
      <div className="mt-2 space-y-3">{children}</div>
    </div>
  );
}

function B({ children }: { children: ReactNode }) {
  return <strong className="font-semibold text-foreground">{children}</strong>;
}

function Bullets({ items, crosses = false }: { items: ReactNode[]; crosses?: boolean }) {
  return (
    <ul className="space-y-2.5">
      {items.map((item, i) => (
        <li key={i} className="flex gap-3">
          {crosses ? (
            <X className="mt-1.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          ) : (
            <Check className="mt-1.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
          )}
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function Note({
  title,
  children,
  warning = false,
}: {
  title: string;
  children: ReactNode;
  warning?: boolean;
}) {
  return (
    <aside
      className={`rounded-xl border px-5 py-4 ${warning ? "border-warning/40 bg-warning/10" : "border-primary/30 bg-primary/5"}`}
    >
      <p
        className={`font-mono text-[11px] font-semibold tracking-[0.16em] uppercase ${warning ? "text-warning" : "text-primary"}`}
      >
        {title}
      </p>
      <div className="mt-2 space-y-2 text-sm leading-6 text-foreground/90">{children}</div>
    </aside>
  );
}

function Diagram({ label, children }: { label: string; children: string }) {
  return (
    <figure className="overflow-hidden rounded-xl border border-border bg-surface">
      <figcaption className="border-b border-border px-4 py-2 font-mono text-[10px] tracking-[0.18em] text-muted-foreground uppercase">
        {label}
      </figcaption>
      <pre className="overflow-x-auto p-4 font-mono text-[11px] leading-6 text-foreground sm:text-xs">
        {children}
      </pre>
    </figure>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-t border-border py-3 sm:grid-cols-[10rem_1fr] sm:gap-5">
      <dt className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="text-sm leading-6 text-foreground">{children}</dd>
    </div>
  );
}

const ext = "inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline";
const internal = "text-primary underline-offset-4 hover:underline";

function WhitepaperPage() {
  return (
    <div id="whitepaper-doc" className="mx-auto max-w-7xl px-5 py-10 sm:py-14">
      <header className="relative overflow-hidden rounded-2xl border border-border bg-surface px-6 py-9 sm:px-10 sm:py-12">
        <div
          className="pointer-events-none absolute -top-24 -right-20 h-72 w-72 rounded-full border border-primary/15"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute -top-16 -right-12 h-56 w-56 rounded-full border border-primary/10"
          aria-hidden
        />
        <div className="relative grid gap-10 lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-end">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <Status tone="building">Working draft 0.1</Status>
              <span className="font-mono text-[11px] tracking-[0.2em] text-muted-foreground uppercase">
                12 December 2026
              </span>
            </div>
            <p className="mt-8 font-mono text-[11px] tracking-[0.28em] text-primary uppercase">
              Seeds technical whitepaper
            </p>
            <h1 className="mt-4 max-w-3xl font-display text-4xl leading-[1.03] font-bold tracking-[-0.035em] text-foreground sm:text-6xl">
              Wallet-native trading.
              <br />
              Exchange-grade execution.
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-8 text-foreground/85">
              A dedicated-pocket architecture for centralized order matching, scoped signing
              authority and direct settlement between traders’ own wallet addresses.
            </p>
          </div>
          <dl className="rounded-xl border border-border bg-background/70 p-5">
            {[
              ["Document", "Technical architecture"],
              ["Audience", "Members, wallet teams, auditors"],
              ["Settlement", "On-chain, wallet to wallet"],
              ["Root phrase", "Never sent to Seeds"],
              ["Status", "Unlisted working draft"],
            ].map(([k, v]) => (
              <div key={k} className="border-b border-border py-3 last:border-0">
                <dt className="font-mono text-[10px] tracking-[0.15em] text-muted-foreground uppercase">
                  {k}
                </dt>
                <dd className="mt-1 text-sm font-semibold text-foreground">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </header>

      <div className="mt-5 rounded-xl border border-warning/40 bg-warning/10 px-5 py-4 text-sm leading-6 text-foreground/90">
        <B>Draft, not a final claim of completion.</B> This paper distinguishes implemented Seeds
        behavior from the signing service still being built with TSD Bridge. It is deliberately
        unlinked and excluded from search indexing while the technical, security and legal wording
        is reviewed. It is not an investment offer or a promise of returns.
      </div>

      <div
        data-export-hide
        className="mt-4 flex flex-wrap items-center gap-3 text-sm text-muted-foreground"
      >
        <span>Also available as:</span>
        <a
          href="/whitepaper-files/seeds-whitepaper-draft.pdf"
          className="rounded-full border border-border px-3 py-1 font-semibold text-foreground hover:bg-surface"
        >
          PDF
        </a>
        <a
          href="/whitepaper-files/seeds-whitepaper-deck.pptx"
          className="rounded-full border border-border px-3 py-1 font-semibold text-foreground hover:bg-surface"
        >
          Slide deck (PowerPoint)
        </a>
      </div>

      <div className="mt-12 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-14">
        <aside className="hidden lg:block">
          <nav
            aria-label="Whitepaper contents"
            className="sticky top-24 max-h-[calc(100vh-8rem)] overflow-y-auto pr-2"
          >
            <p className="font-mono text-[11px] tracking-[0.24em] text-primary uppercase">
              Contents
            </p>
            <ol className="mt-4 space-y-2.5 text-sm">
              {toc.map(([id, label], i) => (
                <li key={id} className="flex gap-2">
                  <span className="font-mono text-[10px] leading-5 text-muted-foreground">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <a
                    href={`#${id}`}
                    className="text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {label}
                  </a>
                </li>
              ))}
            </ol>
            <div className="mt-7 border-t border-border pt-5">
              <p className="font-mono text-[10px] tracking-[0.16em] text-muted-foreground uppercase">
                Document conventions
              </p>
              <div className="mt-3 space-y-2 text-xs text-muted-foreground">
                <p>
                  <Status>Implemented</Status>
                </p>
                <p>
                  <Status tone="building">In development</Status>
                </p>
              </div>
            </div>
          </nav>
        </aside>

        <article className="max-w-3xl">
          <details className="mb-10 rounded-xl border border-border bg-surface px-5 py-3 lg:hidden">
            <summary className="cursor-pointer font-mono text-[11px] tracking-[0.2em] text-primary uppercase">
              Contents
            </summary>
            <ol className="mt-3 space-y-2 pb-2 text-sm">
              {toc.map(([id, label], i) => (
                <li key={id}>
                  <a href={`#${id}`} className="text-muted-foreground hover:text-foreground">
                    {i + 1}. {label}
                  </a>
                </li>
              ))}
            </ol>
          </details>

          <div className="space-y-12">
            <PaperSection id="abstract" n={1} title="Abstract">
              <p>
                Centralized exchanges are fast because they keep the order book, the balances and
                the keys in one place. That convenience creates a single pool of assets that can be
                hacked, frozen, misused or lost through insolvency. A purely on-chain exchange
                removes that pool but introduces different costs: every action can require a wallet
                prompt, a network fee and a block delay.
              </p>
              <p>
                <B>Seeds separates matching from the wallet root and pooled exchange balances.</B>{" "}
                The order book and market data run centrally. Assets remain at dedicated wallet
                addresses derived from a member’s existing wallet. For active trading, the member
                delegates a narrow set of pocket keys—not their recovery phrase or savings
                branches—to Seeds. Seeds encrypts those keys, binds their use to recorded approvals
                and transaction limits, and settles fills with real blockchain payments directly
                between buyer and seller.
              </p>
              <p>
                The result is intended to feel like a centralized exchange: a live book, resting
                limit orders, immediate market orders, bots and cross-chain routes. It does not
                require an omnibus exchange balance or an internal IOU ledger. The novel work is the
                combination of{" "}
                <B>
                  dedicated deterministic pockets, portable wallet-derived identity, scoped and
                  revocable signing delegation, evidence-preserving settlement, and a planned
                  independent policy-signing boundary with TSD Bridge.
                </B>
              </p>
              <Note title="The important caveat">
                <p>
                  “Non-custodial” must not be read as “trustless.” While an instant-access link is
                  active, Seeds can sign from that trading pocket. The recovery phrase and other
                  wallet branches remain outside Seeds, but the delegated pocket still carries
                  key-compromise and software risk. The wider TSD Bridge work addresses related
                  operational-key risk in conversion paths; it does not remove member-pocket risk.
                </p>
              </Note>
            </PaperSection>

            <PaperSection id="model" n={2} title="The wallet-native exchange model">
              <p>
                A conventional exchange deposit changes both the location and the legal/operational
                control of an asset. Seeds instead treats the member’s pocket address as the source
                of truth for funds and its own database as the source of truth for orders, approvals
                and settlement state.
              </p>
              <Diagram label="Logical separation of duties">{`MEMBER WALLET                    SEEDS                       BLOCKCHAINS
────────────────────────         ─────────────────────       ─────────────────────
Recovery phrase                  Order book                  Public balances
Savings branches        ───────▶ Matching engine             Transaction confirmations
Trading pocket                   Approval records            Direct member payments
Signature / consent              Settlement state            Independent evidence
       │                               │                               ▲
       └──── scoped pocket keys ───────┴──── signed transactions ──────┘`}</Diagram>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-border bg-surface p-5">
                  <ArrowLeftRight className="h-5 w-5 text-primary" aria-hidden />
                  <h3 className="mt-3 font-display font-semibold text-foreground">
                    Centralized where it helps
                  </h3>
                  <p className="mt-2 text-sm leading-6">
                    Price discovery, matching, API access, market data, risk checks and user
                    experience.
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-5">
                  <Network className="h-5 w-5 text-primary" aria-hidden />
                  <h3 className="mt-3 font-display font-semibold text-foreground">
                    Public where it matters
                  </h3>
                  <p className="mt-2 text-sm leading-6">
                    Asset ownership, settlement transactions, confirmation status and independently
                    inspectable payment history.
                  </p>
                </div>
              </div>
              <Sub title="Design goals">
                <Bullets
                  items={[
                    <>
                      Never require or receive a member’s <B>whole recovery phrase</B>.
                    </>,
                    <>
                      Keep savings and unrelated wallet branches outside the exchange’s signing
                      reach.
                    </>,
                    <>
                      Let people use existing wallets and hardware rather than download another
                      custodial wallet.
                    </>,
                    <>
                      Make every send follow an explicit, bounded authorization and leave durable
                      transaction evidence.
                    </>,
                    <>Make recovery and revocation understandable before money moves.</>,
                    <>
                      Reduce concentrated trust over time through independent signing controls and
                      public verification.
                    </>,
                  ]}
                />
              </Sub>
            </PaperSection>

            <PaperSection
              id="pockets"
              n={3}
              title="Trading pockets: the security boundary"
              status={<Status>Implemented</Status>}
            >
              <p>
                A <B>trading pocket</B> is a dedicated family of blockchain accounts derived at a
                fixed account number inside a hierarchical deterministic (HD) wallet. Seeds uses
                pocket <B>1106</B>. Each supported coin has its own standard derivation path beneath
                that pocket, while the member’s ordinary savings accounts remain separate.
              </p>
              <Diagram label="One wallet, separate branches">{`MEMBER-CONTROLLED WALLET ROOT — never sent to Seeds
│
├── Account 0 and other existing accounts
│   └── Savings and ordinary wallet activity — not shared
│
└── Trading pocket 1106
    ├── TEXITcoin: m/44'/696969'/1106'
    ├── ISK:       m/44'/969696'/1106'
    ├── Bitcoin:   m/44'/0'/1106'
    ├── Litecoin:  m/44'/2'/1106'
    ├── EVM:       m/44'/60'/1106'
    └── Other explicitly supported coin paths`}</Diagram>
              <p>
                For account-based extended keys, Seeds derives receive child <B>0/0</B> from the
                submitted public account key. The private material shared for instant access is the
                pocket’s account-level private material, not the wallet root. Different curves and
                chains use their specified formats, including SLIP-0010 Ed25519 and Cardano’s Icarus
                derivation where applicable.
              </p>
              <Sub title="What the boundary does—and does not do">
                <Bullets
                  items={[
                    <>
                      <B>Limits scope:</B> a pocket key does not derive the member’s savings branch
                      or other accounts.
                    </>,
                    <>
                      <B>Keeps addresses stable:</B> the same wallet rebuilds pocket 1106 after a
                      revoke and re-link, avoiding stranded coins in a rotating account number.
                    </>,
                    <>
                      <B>Supports independent recovery:</B> the member’s wallet root or
                      deterministic outside-wallet signature can derive the pocket without trusting
                      a Seeds database balance.
                    </>,
                    <>
                      <B>Does not make the pocket read-only:</B> whoever holds the pocket’s private
                      material can spend its funds.
                    </>,
                    <>
                      <B>Does not protect against root compromise:</B> anyone with the original
                      recovery phrase can still derive every branch, including the pocket.
                    </>,
                  ]}
                />
              </Sub>
              <Note title="Pocket hygiene" warning>
                <p>
                  Use the pocket for active trading, not long-term savings. Revoking Seeds’ copy of
                  a key does not move coins to another address, and it cannot undo a payment already
                  broadcast.
                </p>
              </Note>
            </PaperSection>

            <PaperSection
              id="wallets"
              n={4}
              title="Using a wallet you already have"
              status={<Status>Implemented</Status>}
            >
              <p>
                Seeds supports two account models. A member can sign in through Honest.Money and
                link any supported pocket source, or begin directly with a coin or outside wallet.
                Outside-wallet members are not forced to create an Honest.Money membership.
              </p>
              <dl>
                <Fact label="HME Wallet">
                  Link the built-in trading pocket with a signed, encrypted QR hand-off. The main
                  wallet and recovery phrase stay in the wallet.
                </Fact>
                <Fact label="Cold Storage Coin">
                  Scan the coin on the separate Seeds Key page. The phrase is reduced locally to an
                  identity and pocket keys; it is not submitted to Seeds.
                </Fact>
                <Fact label="HME Vault">
                  An offline Vault device verifies the signed Seeds request and performs the
                  derivation offline.
                </Fact>
                <Fact label="MetaMask / EVM">
                  Sign standardized messages through an EIP-1193 wallet. Rabby, Coinbase Wallet and
                  compatible phone wallets use the same model.
                </Fact>
                <Fact label="Ledger / Trezor">
                  Use the hardware wallet through a compatible interface such as MetaMask or the
                  vendor’s supported connection. The hardware device authorizes the message
                  signatures; no recovery phrase is typed.
                </Fact>
                <Fact label="Phantom / Solana">
                  Use Sign-In with Solana where available, with an exact byte-for-byte
                  signed-message check, or a supported message-signature fallback.
                </Fact>
              </dl>
              <Sub title="How an outside wallet creates a pocket without revealing its phrase">
                <ol className="list-decimal space-y-3 pl-5">
                  <li>
                    Seeds opens the separate <B>key.seeds.honest.money</B> page with a short-lived,
                    single-use request.
                  </li>
                  <li>
                    The wallet signs the same fixed, host-bound Sign-In with Ethereum or Sign-In
                    with Solana style message twice. If the signatures differ, Seeds Key stops
                    because the wallet could not rebuild the same pocket. These signatures move no
                    coins and grant no token allowance.
                  </li>
                  <li>
                    On the device, HKDF-SHA256 turns the repeated signature and the permanent Seeds
                    Key host into deterministic entropy for a new 24-word pocket phrase.
                  </li>
                  <li>
                    The device derives only pocket 1106, encrypts the pocket private material to
                    Seeds’ one-time recipient key, and obtains a third signature over the exact
                    short-lived hand-off.
                  </li>
                  <li>
                    Seeds verifies the identity, domain, challenge, requested paths and
                    public/private key correspondence before storing anything.
                  </li>
                </ol>
              </Sub>
              <Note
                title="A hardware wallet does not keep the derived pocket on the hardware"
                warning
              >
                <p>
                  Ledger or Trezor protects the original wallet’s root key while producing the
                  signatures. The deterministic signature is then used off-device to derive a
                  separate Seeds pocket, and Seeds receives that pocket’s delegated private
                  material. The original wallet is not exposed by this alone, but the new pocket is
                  not hardware-only. Treat the signature as sensitive: anyone who obtains the exact
                  pocket-opening signature can rebuild that pocket.
                </p>
              </Note>
              <p>
                Wallets whose signatures are not deterministic—such as some smart-contract, passkey
                or shared-custody wallets—cannot reliably rebuild this kind of pocket and are
                refused for this flow. Support also depends on the wallet exposing the required
                signature method.
              </p>
            </PaperSection>

            <PaperSection
              id="linking"
              n={5}
              title="The link and hand-off protocol"
              status={<Status>Implemented</Status>}
            >
              <p>
                Linking is a signed key-delegation ceremony, not a wallet deposit. The design
                assumes a hostile network and a possible look-alike site, so the request is
                domain-bound, time-limited and single-use.
              </p>
              <Diagram label="Simplified link ceremony">{`SEEDS                              MEMBER DEVICE / SEEDS KEY
  │ 1. Create one-time request + recipient keypair             │
  │──────────── manifest: domain, challenge, paths ───────────▶│
  │                                                            │ 2. Check exact Seeds origin
  │                                                            │    and matching pairing code
  │                                                            │ 3. Derive pocket 1106 locally
  │                                                            │ 4. Seal pocket keys to recipient
  │ 5. Signed identity + paths + payload hash + sealed keys    │
  │◀───────────────────────────────────────────────────────────│
  │ 6. Verify signature, expiry, paths and key correspondence  │
  │ 7. Seal for storage; no coins move                         │`}</Diagram>
              <Sub title="Transport protection">
                <p>
                  The wallet hand-off uses an ephemeral <B>X25519</B> shared secret,{" "}
                  <B>HKDF-SHA256</B> and <B>AES-256-GCM</B>. The signed message includes the Seeds
                  domain, challenge, mode, pocket paths and a hash of the sealed payload. A modified
                  payload therefore fails both cryptographic and application-level checks.
                </p>
              </Sub>
              <Sub title="Human and application checks">
                <Bullets
                  items={[
                    "The Seeds tab and Seeds Key page show the same three-digit pairing code.",
                    "The member sees a short identity name and confirms it is the wallet they intended to use.",
                    "Seeds Key accepts a manifest only from the exact live Seeds origin and sends it back only to that same origin.",
                    "Requests expire after ten minutes and can be consumed once.",
                    "A different pocket key arriving during re-sign-in is held rather than silently replacing the active link; alerts and fresh confirmation are required.",
                    "One pocket cannot become a second member’s account or be silently shared between accounts.",
                  ]}
                />
              </Sub>
              <p>
                New “approve every trade in HME Wallet” links are currently refused. Existing
                view/approve links remain unable to send through Seeds. The active instant-access
                model deliberately delegates pocket signing to Seeds until revoked.
              </p>
            </PaperSection>

            <PaperSection
              id="storage"
              n={6}
              title="How Seeds stores and protects pocket keys"
              status={<Status>Implemented · migration-aware</Status>}
            >
              <p>
                Seeds’ storage design uses <B>envelope encryption</B>: the pocket material is
                encrypted with a unique symmetric data key, and AWS Key Management Service (KMS)
                protects that data key. The database does not need to contain a reusable plaintext
                master key.
              </p>
              <Diagram label="Envelope-encrypted pocket record">{`PLAINTEXT POCKET MATERIAL (server memory only while needed)
                    │
                    ▼  unique AES-256 data key + random nonce
        AES-256-GCM authenticated encryption
                    │
                    ▼
        CIPHERTEXT + KMS-WRAPPED DATA KEY  ──▶ database
                    │
        KMS encryption context = purpose + exact record reference
                    │
        Unlock requires AWS KMS Decrypt with the same context`}</Diagram>
              <Sub title="Protection layers">
                <Bullets
                  items={[
                    <>
                      <B>Per-record data keys:</B> each stored pocket bundle receives its own
                      AES-256 data key from KMS; only the wrapped copy is stored.
                    </>,
                    <>
                      <B>Authenticated encryption:</B> AES-256-GCM detects ciphertext tampering
                      before plaintext is accepted.
                    </>,
                    <>
                      <B>Record binding:</B> the KMS encryption context identifies the purpose and
                      exact link/request record, so copying ciphertext to another row does not make
                      it valid.
                    </>,
                    <>
                      <B>Audited unlocks:</B> every KMS unwrap requires a Decrypt call, producing an
                      AWS audit event associated with the referenced record.
                    </>,
                    <>
                      <B>Operational alarms:</B> CloudWatch alarms can notify the team through
                      signed alert delivery when key activity needs attention.
                    </>,
                    <>
                      <B>Fail-closed configuration:</B> a partially configured or unreachable KMS
                      setup refuses sealing/unlocking rather than silently saving plaintext or using
                      a weaker fallback.
                    </>,
                    <>
                      <B>Short-lived plaintext:</B> data-key buffers and derived private-key buffers
                      are wiped where the runtime permits after use.
                    </>,
                  ]}
                />
              </Sub>
              <Note title="Legacy migration is part of the design">
                <p>
                  Older records sealed with Seeds’ previous single-setting encryption remain
                  readable during migration. A one-way re-lock operation moves them to KMS and
                  refuses to move them back. This paper does not claim every historical record has
                  already been migrated; deployment state must be verified before the final version.
                </p>
              </Note>
              <Sub title="What KMS does not solve">
                <p>
                  KMS protects stored keys and creates a strong audit boundary, but an authorized
                  Seeds signing process can still request a decrypt. If the application, its
                  authorization logic and its AWS credentials are all compromised together,
                  encryption at rest alone cannot prevent misuse. That is why approvals, caps,
                  claims and transaction evidence matter. The planned TSD Bridge signer separately
                  protects bridge operational keys; it is not a replacement for member-pocket
                  authorization.
                </p>
              </Sub>
            </PaperSection>

            <PaperSection
              id="signing"
              n={7}
              title="Authorization and signing today"
              status={<Status>Implemented</Status>}
            >
              <p>
                A stored key is not, by itself, an instruction to pay. Seeds maintains a server-side
                approval record describing the permitted action. The signing path must consume a
                live approval matching the owner, purpose, asset, amount, source, destination and
                expiry; additional terms apply to orders and swaps.
              </p>
              <Sub title="Order-book approvals">
                <Bullets
                  items={[
                    <>
                      The owner approves an order <B>when it is placed</B>, not after a match.
                    </>,
                    <>
                      A sell approval caps the coin amount. A buy approval caps size multiplied by
                      the limit or displayed market-protection price.
                    </>,
                    <>
                      Each fill derives authority from that original order approval. Fills must be
                      at the approved limit or better, and cumulative fills cannot exceed the
                      approved total.
                    </>,
                    <>
                      Cancelling the order ends its approval. Revoking the pocket link cancels
                      outstanding approvals.
                    </>,
                    <>
                      Telegram buttons are HMAC-signed for a particular request and owner, and count
                      only from that owner’s verified private chat.
                    </>,
                  ]}
                />
              </Sub>
              <Sub title="Before a key is used">
                <ol className="list-decimal space-y-3 pl-5">
                  <li>Re-read the current pocket, balance, fee reserve and authorization state.</li>
                  <li>Reserve the amount against the authorization’s cumulative cap atomically.</li>
                  <li>
                    Claim the exact settlement leg so two workers cannot broadcast it together.
                  </li>
                  <li>
                    Build and validate the transaction, then unlock only the required pocket
                    material.
                  </li>
                  <li>
                    Record the exact signed bytes, transaction identifier, network and relevant
                    nonce before broadcast where the chain permits.
                  </li>
                  <li>
                    Broadcast once and monitor confirmation. An ambiguous network answer is not
                    treated as permission to sign a replacement.
                  </li>
                </ol>
              </Sub>
              <Note title="Approval is a bound, not a blanket permission">
                <p>
                  The useful security property is not merely “the member tapped a button.” It is
                  that the resulting spend must match the exact terms the member authorized and
                  cannot exceed their cumulative cap.
                </p>
              </Note>
              <Sub title="Withdrawals have additional gates">
                <p>
                  Seeds-signed withdrawals require a confirmed email code bound to the exact
                  withdrawal details, a fresh authenticator code, and the member’s chosen PIN and/or
                  Telegram approval. The wallet link must also be newer than the latest
                  security-factor changes. These controls differ from order placement because an
                  outside-address withdrawal is not bounded by a resting order’s terms.
                </p>
              </Sub>
            </PaperSection>

            <PaperSection
              id="bridge"
              n={8}
              title="The TSD Bridge signing service"
              status={<Status tone="building">Design + key preparation</Status>}
            >
              <p>
                TSD Bridge is the issuer and conversion service used when a Seeds route moves
                between TSD and supported external assets. Its signing-system migration matters to
                Seeds because a member’s swap can depend on a bridge payout.{" "}
                <B>The two systems have different keys and duties:</B> Seeds signs delegated
                member-pocket payments; TSD Bridge operates the bridge’s issuance, conversion and
                payout infrastructure. The current integration does not make Seeds a bridge
                co-signer.
              </p>
              <Note title="Current-state disclosure" warning>
                <p>
                  The independent signer is{" "}
                  <B>not deployed as live transaction protection in the reviewed source</B>. Today’s
                  bridge application still derives private children from server-configured mnemonic
                  roots and signs inside the bridge process. The work below is a target architecture
                  plus preparation code and rehearsals—not a claim of completed production cutover.
                </p>
              </Note>
              <Sub title="The target rule: “the bridge decides, the signer signs”">
                <p>
                  The proposed signer runs in a{" "}
                  <B>separate AWS account, outside the bridge’s deployment authority</B>. The bridge
                  can request a signature for an authorized order, but it should not be able to
                  rewrite the signer’s code, alter its policy, clear its pause switch or directly
                  extract its keys. The signer has a narrow mutually authenticated endpoint,
                  independent read-only access to order records and blockchain data, and its own
                  signing ledger.
                </p>
                <Diagram label="Target trust separation — not yet production">{`SEEDS                           TSD BRIDGE                    INDEPENDENT SIGNER
Member pocket keys              Order / conversion state       Separate AWS account
Seeds approvals                 API authentication             Separate deployment authority
       │                        Business decision              Independent policy checks
       │                              │                        Independent signing ledger
       └── TSD conversion request ───▶│── unsigned transaction ─▶│
                                      │   + order reference      │ Decode actual transaction
                                      │                          │ Read order + chain itself
                                      │                          │ Refuse mismatch / replay
                                      │◀──── one signature ──────┤
                                      │ Save signed identity     │ Pause it can control itself
                                      ▼ before broadcast         ▼
                                 BLOCKCHAIN                 No general-purpose signing API`}</Diagram>
              </Sub>
              <Sub title="Independent verification before every signature">
                <p>
                  The signer must decode the <B>actual unsigned transaction</B>, not trust a
                  friendly summary supplied by the bridge. It independently compares the source,
                  destination, amount, token, chain and fee ceiling with order data and chain state
                  it reads itself. An undecodable field, mismatch, exceeded policy limit or replay
                  must produce a refusal.
                </p>
                <Bullets
                  items={[
                    "One order identity and one signed-transaction identity are recorded before broadcast.",
                    "A second signing request for the same order is refused by default.",
                    "Re-signing an already-signed or uncertain-outcome order requires recorded human confirmation.",
                    "The exact signed bytes and transaction hash are preserved before submission; the returned broadcast hash is checked.",
                    "An uncertain network answer is not treated as proof of failure or permission to pay again.",
                  ]}
                />
              </Sub>
              <Sub title="The first three operational key roles">
                <p>
                  The preparation package defines three <B>secp256k1 KMS-generated key roles</B>:
                  TEXITcoin gas, Ethereum payouts and Base payouts. Its policy grants signing only
                  to a placeholder runtime role; the administrator can inspect and recover
                  configuration but is not granted ordinary signing permission in that prepared
                  policy. These scripts create public material and addresses only—they do not deploy
                  the runtime, fund the wallets or switch the bridge over.
                </p>
                <p>
                  These keys are designed to be{" "}
                  <B>non-exportable and without a plaintext paper backup</B>. Loss therefore means
                  replacing the key and its operational wallet, with any float deliberately bounded.
                  Non-exportability alone is not enough: a compromised runtime could still request a
                  bad signature, which is why independent transaction policy is the central control.
                </p>
              </Sub>
              <Sub title="Issuer and deposit-branch keys are separate problems">
                <p>
                  The three-key package does <B>not</B> complete the whole custody migration. The
                  proposed issuer design requires a separate paper-backed root, an observed offline
                  ceremony and independently tested recovery. Deposit-branch custody also remains
                  unresolved: KMS cannot by itself perform every HD child-derivation scheme, and
                  runtime-held branches, protected enclaves and forwarding designs have different
                  trade-offs. No final whitepaper should claim that all bridge keys are independent
                  or recoverable until those designs are accepted and tested.
                </p>
              </Sub>
              <Sub title="Approvals are not threshold cryptography">
                <p>
                  The bridge source implements optional amount-tiered application approvals,
                  distinct-approver rules, order-snapshot binding and an owner-override path. The
                  reviewed code does not establish which optional approvals are enabled in
                  production. Those are database and operational controls. They are <B>not</B> a
                  cryptographic 2-of-3 wallet or proof that several independent machines must sign.
                  A future hardware quorum must not be claimed until it exists and is verified
                  on-chain.
                </p>
              </Sub>
              <Sub title="Audit trail and recovery limits">
                <p>
                  Current bridge order events are useful operational records, but some are
                  best-effort and are not a fail-closed signing ledger. The independent signer’s own
                  ledger is therefore an acceptance requirement, not a feature to infer from today’s
                  event history. Planned log retention and alerts also need live delivery and
                  protection tests; a rehearsal with disposable keys does not prove production-key
                  recovery.
                </p>
                <p>
                  Issuer-key loss could stop grants and burns even if some payouts remained
                  possible. Recovery and shutdown wording must therefore avoid promising
                  uninterrupted redemption. Similarly, an administrator’s ability to rewrite policy
                  and the absence of a deployed organization-level prevention control mean that
                  alerts may detect a dangerous change without necessarily preventing it.
                </p>
              </Sub>
              <Sub title="Acceptance gates before this becomes “live”">
                <Bullets
                  items={[
                    "Deploy the independently administered runtime with no attached bridge-deployment role.",
                    "Prove transaction-decoding and policy-refusal tests against malformed, changed and replayed requests.",
                    "Run a shadow period comparing the signer’s decisions with real orders without granting it production authority.",
                    "Create and read back the real public keys and addresses; fund only bounded operational balances.",
                    "Prove pause behavior, signing-ledger recovery, alert delivery and protected log retention in the live environment.",
                    "Cut over one narrowly scoped operation at a time, with rollback and signed-evidence checks.",
                    "Resolve deposit-branch custody and complete the separately reviewed issuer ceremony before claiming full migration.",
                  ]}
                />
              </Sub>
              <p>
                Seeds’ signed status callbacks from the bridge use HMAC-SHA256 tied to an API
                credential. That authenticates a web message; it is distinct from signing a
                blockchain transaction and must not be presented as shared custody.
              </p>
            </PaperSection>

            <PaperSection
              id="settlement"
              n={9}
              title="Order-book settlement without an exchange balance"
              status={<Status>Implemented</Status>}
            >
              <p>
                Seeds matches orders off-chain but does not treat a match as a completed asset
                transfer. A fill creates two settlement legs: one payer sends directly to the other
                member’s pocket address. Seeds reserves both sides before either payment starts,
                then sends the taker side and waits for the required confirmation before releasing
                the maker side.
              </p>
              <Diagram label="Two-leg settlement sequence">{`1. Match       Buyer and seller orders cross within their approved terms.
2. Preflight   Recheck both pockets, destinations, balances and network-fee reserves.
3. Reserve     Bind both legs to the original order approvals and cumulative caps.
4. First send  Taker’s pocket → maker’s pocket; save signed evidence before broadcast.
5. Confirm     Watch the real blockchain, not a database-only balance.
6. Second send Maker’s pocket → taker’s pocket; preserve the same evidence rules.
7. Complete    Both legs have confirmed on-chain.`}</Diagram>
              <Sub title="Why the evidence is saved before broadcast">
                <p>
                  A server can lose its network connection after submitting a transaction without
                  learning whether it was accepted. Blindly signing and sending again can pay twice.
                  Seeds therefore preserves the exact signed transaction and its identifiers so a
                  recovery worker can inspect or resubmit the same payment rather than create a
                  second one.
                </p>
              </Sub>
              <Sub title="Failure behavior">
                <Bullets
                  items={[
                    "A slow node or an inconclusive lookup causes waiting or a bounded retry, not an automatic accusation or duplicate payment.",
                    "A missing, replaced or definitively rejected payment can move the trade into dispute and freeze further risky activity by that payer.",
                    "Coins set aside for open orders and unsettled trades are excluded from other Seeds-initiated spends.",
                    "Public trade history does not treat a cancelled match or a merely signed transaction as a completed market trade.",
                  ]}
                />
              </Sub>
              <p>
                This is <B>sequential atomicity, not a single atomic blockchain transaction</B>. One
                side can confirm while the other is delayed. The protocol’s job is to detect that
                state, preserve evidence and avoid compounding it; it cannot eliminate counterparty
                or chain-reorganization risk.
              </p>
            </PaperSection>

            <PaperSection id="recovery" n={10} title="Revocation, withdrawal and recovery">
              <Sub title="Revocation">
                <p>
                  Revoking on Seeds marks the active link revoked, deletes its stored key ciphertext
                  and cancels outstanding approvals. It does not move coins, change the pocket’s
                  addresses or reverse a payment already sent. Members can also use the
                  owner-verified Telegram revocation control; HME Wallet revocation is handled by
                  the wallet ecosystem.
                </p>
              </Sub>
              <Sub title="Independent control">
                <p>
                  The recovery phrase remains the root of recovery for HME Wallet, Cold Storage Coin
                  and HME Vault users. For an outside-wallet-derived pocket, the original wallet and
                  the exact host-bound signature algorithm rebuild the same deterministic pocket.
                  That makes the permanent Seeds Key host and reproducible recovery tooling part of
                  the availability model.
                </p>
              </Sub>
              <Note title="Recovery is chain- and tooling-dependent" warning>
                <p>
                  Not every wallet displays every derived coin or supports every curve and path.
                  After revocation, some assets may require importing the phrase into compatible
                  software or using dedicated recovery tooling. Members should not leave assets they
                  cannot independently recover, and the final whitepaper should link a tested
                  recovery guide for every supported family.
                </p>
              </Note>
              <Sub title="If Seeds disappears">
                <Bullets
                  items={[
                    "Coins remain at public blockchain addresses; they are not liabilities on a Seeds balance sheet.",
                    "The member still needs the correct root/signature, derivation paths and compatible software to move them.",
                    "An already broadcast transaction can still confirm; an unbroadcast order is only data and cannot settle without the required signing path.",
                    "A future independent signer must publish a documented shutdown and recovery procedure before the final paper claims improved availability.",
                  ]}
                />
              </Sub>
            </PaperSection>

            <PaperSection id="threats" n={11} title="Threat model and honest limits">
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full min-w-[36rem] text-left text-sm leading-6">
                  <thead className="bg-surface font-mono text-[10px] tracking-[0.13em] text-muted-foreground uppercase">
                    <tr>
                      <th className="px-4 py-3 font-medium">Threat</th>
                      <th className="px-4 py-3 font-medium">Controls</th>
                      <th className="px-4 py-3 font-medium">Residual risk</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {[
                      [
                        "Database theft",
                        "Per-record envelope encryption and KMS-wrapped data keys",
                        "Application/AWS compromise can still request authorized decrypts",
                      ],
                      [
                        "Look-alike linking page",
                        "Exact origin allow-list, host-bound messages, pairing code, short-lived single-use requests",
                        "User/device compromise and misleading wallet displays remain possible",
                      ],
                      [
                        "Hijacked Seeds session",
                        "Owner-bound approvals, verified Telegram chat, optional PIN, fresh authenticator/email checks for withdrawals",
                        "Order approval can still authorize future fills within its cap",
                      ],
                      [
                        "Worker retry / double send",
                        "Atomic cap reservation and leg claim; signed bytes and txid saved before broadcast",
                        "Chain-specific ambiguity and implementation bugs cannot be reduced to zero",
                      ],
                      [
                        "Malicious insider",
                        "KMS audit trail, alarms, scoped approvals and operational separation",
                        "Current application-held pocket keys remain a concentrated trust point",
                      ],
                      [
                        "Member moves funds mid-settlement",
                        "Readiness checks, set-asides, sequential release and dispute/freeze handling",
                        "The member’s own wallet can create competing transactions",
                      ],
                      [
                        "Seed loss or phishing",
                        "Pocket isolation; Seeds never asks for the root phrase",
                        "The root phrase still controls every branch; no one can restore a lost root",
                      ],
                    ].map(([threat, controls, residual]) => (
                      <tr key={threat}>
                        <th
                          scope="row"
                          className="px-4 py-4 align-top font-semibold text-foreground"
                        >
                          {threat}
                        </th>
                        <td className="px-4 py-4 align-top">{controls}</td>
                        <td className="px-4 py-4 align-top">{residual}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Sub title="Explicit non-claims">
                <Bullets
                  crosses
                  items={[
                    "Seeds does not claim that encryption makes an actively used online key impossible to misuse.",
                    "Seeds does not claim that two separate blockchain payments are inherently atomic.",
                    "Seeds does not claim that a hardware wallet protects a separately derived delegated pocket in the same way it protects the original wallet.",
                    "Seeds does not claim that stablecoins, bridges, third-party networks or market prices are risk-free.",
                    "Seeds does not claim that independent review proves the absence of bugs or guarantees reimbursement after a loss.",
                  ]}
                />
              </Sub>
              <p>
                The full risk discussion remains in the{" "}
                <Link to="/risk" className={internal}>
                  Risk Disclosure
                </Link>
                . This whitepaper describes architecture, not legal custody status in any
                jurisdiction; that classification requires separate counsel.
              </p>
            </PaperSection>

            <PaperSection id="verification" n={12} title="Verification, references and open work">
              <Sub title="What a reader can check">
                <Bullets
                  items={[
                    <>
                      Compare pocket receive addresses with the published derivation paths; never
                      enter a recovery phrase into a website to perform that check.
                    </>,
                    <>
                      Inspect each settlement’s sender, recipient and confirmation on the relevant
                      public blockchain explorer.
                    </>,
                    <>
                      Review the public{" "}
                      <Link to="/custody" className={internal}>
                        Custody Ledger
                      </Link>{" "}
                      for aggregate delegated-key counts and deletion events.
                    </>,
                    <>
                      Read the{" "}
                      <Link to="/proof/code" className={internal}>
                        code and verification guide
                      </Link>
                      , public market API and published derivation references.
                    </>,
                    <>
                      Compare the wallet’s displayed domain, identity, pocket number, paths and
                      payload digest with the request shown on Seeds.
                    </>,
                  ]}
                />
              </Sub>
              <Sub title="Core standards and background">
                <ul className="space-y-2 text-sm">
                  {[
                    [
                      "BIP-32 — hierarchical deterministic wallets",
                      "https://github.com/bitcoin/bips/blob/master/bip-0032.mediawiki",
                    ],
                    [
                      "BIP-39 — mnemonic recovery phrases",
                      "https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki",
                    ],
                    [
                      "BIP-44 — multi-account HD wallet structure",
                      "https://github.com/bitcoin/bips/blob/master/bip-0044.mediawiki",
                    ],
                    [
                      "SLIP-0010 — Ed25519 private-key derivation",
                      "https://github.com/satoshilabs/slips/blob/master/slip-0010.md",
                    ],
                    ["EIP-4361 — Sign-In with Ethereum", "https://eips.ethereum.org/EIPS/eip-4361"],
                    [
                      "AWS KMS — envelope encryption concepts",
                      "https://docs.aws.amazon.com/kms/latest/developerguide/concepts.html#enveloping",
                    ],
                    ["TEXITcoin and Omni build documentation", "https://texitcoin.org/build"],
                    ["ZeroChill build documentation", "https://zerochill.com/build"],
                  ].map(([label, href]) => (
                    <li key={href}>
                      <a href={href} target="_blank" rel="noreferrer noopener" className={ext}>
                        {label}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </li>
                  ))}
                </ul>
              </Sub>
              <Sub title="Before version 1.0">
                <Bullets
                  items={[
                    "Complete the TSD Bridge protocol review and replace every design statement with its verified deployment status.",
                    "Publish a tested, coin-by-coin independent recovery guide and a signer-shutdown procedure.",
                    "Document the final key-rotation, incident-response and approval-revocation semantics.",
                    "Complete independent security and legal review of both the implementation and the custody terminology.",
                    "Add reproducible source/version references for the exact Seeds and TSD Bridge releases described.",
                  ]}
                />
              </Sub>
              <div className="rounded-xl border border-border bg-surface p-5">
                <div className="flex items-start gap-3">
                  <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
                  <p className="text-sm leading-6 text-foreground/90">
                    Seeds is part of the{" "}
                    <a
                      href="https://honest.money"
                      target="_blank"
                      rel="noreferrer noopener"
                      className={ext}
                    >
                      Honest Money Ecosystem
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    . The project’s goal is not to ask for blind trust; it is to narrow what must be
                    trusted, record what happened and give members a way to verify and recover.
                  </p>
                </div>
              </div>
            </PaperSection>
          </div>

          <footer className="mt-14 border-t border-border pt-6 text-xs leading-5 text-muted-foreground">
            <p>Seeds Technical Whitepaper · Working draft 0.1 · 12 December 2026</p>
            <p className="mt-1">
              Unlisted for collaborative review. No part of this draft is financial, legal or tax
              advice.
            </p>
          </footer>
        </article>
      </div>
    </div>
  );
}
