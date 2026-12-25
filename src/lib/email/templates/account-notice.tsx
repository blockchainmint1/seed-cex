import * as React from "react";
import { Cta, Details, Layout, Note, P, SITE, when } from "../components";

export type AccountNoticeProps = {
  name: string;
  /** Small label above the headline: what part of the account this is about, e.g. "Withdrawal", "Security alert". */
  eyebrow: string;
  /** A full sentence saying what happened. It is the subject line and the title, e.g. "Your withdrawal was sent". */
  headline: string;
  /** One sentence under the title, in plain words. */
  intro: string;
  /** Label and value rows. An empty label continues the row above. */
  rows: [string, string][];
  at: string;
  timezone: string;
  /** Optional sentence after the rows, e.g. what happens next. */
  closing?: string;
  /** Start of the warning line. Defaults to "If this wasn't you: ". */
  ifNotYouLead?: string;
  /** The safest next step if it wasn't them. */
  ifNotYou?: string;
  /** One button. Defaults to the Security page. */
  cta?: { href: string; label: string };
};

/** Tells a member that something happened on their account that was not a settings edit: a withdrawal, a cancelled order, a security event, or a change made by the Seeds team. */
export function AccountNoticeEmail(p: AccountNoticeProps) {
  const cta = p.cta ?? { href: `${SITE}/account/security`, label: "Review your account" };
  return (
    <Layout preview={`${p.headline}. ${p.intro}`} eyebrow={p.eyebrow} title={`${p.headline}.`} footer="security">
      <P>{p.intro}</P>
      <Details rows={[...p.rows, ["When", when(p.at, p.timezone)]]} />
      {p.closing ? <P>{p.closing}</P> : null}
      <Note tone="warn">{p.ifNotYouLead ?? "If this wasn't you: "}{p.ifNotYou ?? "revoke your wallet link (Seeds → Account → Security), sign out of Honest.Money everywhere, and contact support@honest.money."}</Note>
      <Cta href={cta.href}>{cta.label}</Cta>
    </Layout>
  );
}
