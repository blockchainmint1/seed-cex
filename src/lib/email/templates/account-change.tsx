import * as React from "react";
import { Cta, Details, Layout, Note, P, SITE, when } from "../components";

export type AccountChangeProps = {
  name: string;
  /** What follows "You changed your …": a settings noun from CHANGE_THINGS (notices.ts). Callers that pass a headline use it as the row label only. */
  thing: string;
  /** What happened, plain sentence fragments, e.g. ["Default market: TXC/TSD → BTC/TSD"]. */
  changes: string[];
  at: string;
  timezone: string;
  /** Wording of the safest next step if it wasn't them. */
  ifNotYou?: string;
  /** Replaces "You changed your …" when someone else made the change (e.g. an admin). */
  headline?: string;
  /** A sent swap payment, not an account edit or a completed swap. */
  swapPaymentSent?: boolean;
};

export function AccountChangeEmail(p: AccountChangeProps) {
  return (
    <Layout preview={p.swapPaymentSent ? "Your swap payment was sent. This does not yet confirm that your swap is complete." : p.headline ?? `You changed your ${p.thing} on Seeds. If that wasn't you, act now.`} eyebrow={p.swapPaymentSent ? "Swap update" : "Account change"} title={p.headline ?? `You changed your ${p.thing}.`} footer="security">
      <P>{p.swapPaymentSent ? "Seeds sent a payment for your swap. This confirms the payment was sent—not that the destination coins have arrived." : p.headline ? "We're letting you know about a change to your Seeds account." : "We're confirming a change made while signed in to your Seeds account."}</P>
      <Details rows={[
        [p.swapPaymentSent ? "Activity" : "What changed", p.thing],
        ...p.changes.map((c, i): [string, React.ReactNode] => [i === 0 ? "Details" : "", c]),
        ["When", when(p.at, p.timezone)],
      ]} />
      <P>{p.swapPaymentSent ? "Check My swaps for the latest progress and confirmation that your destination coins arrived." : "If this was you, there's nothing else to do."}</P>
      <Note tone="warn">{p.swapPaymentSent ? "If you didn't approve this swap: " : "If you didn't make this change: "}{p.ifNotYou ?? "revoke your wallet link (Seeds → Account → Security), sign out of Honest.Money everywhere, and contact support@honest.money."} Seeds will never ask for your recovery phrase.</Note>
      <Cta href={`${SITE}${p.swapPaymentSent ? "/swap" : "/account/security"}`}>{p.swapPaymentSent ? "View My swaps" : "Review your account"}</Cta>
    </Layout>
  );
}
