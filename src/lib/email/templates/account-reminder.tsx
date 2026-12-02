import * as React from "react";
import { Cta, Details, Layout, Note, P, SITE } from "../components";

export type AccountReminderProps = { name: string; signInWith: string; accountName: string };

/** Sent to the account a wallet already belongs to when someone tries to link that wallet elsewhere. */
export function AccountReminderEmail(p: AccountReminderProps) {
  return (
    <Layout preview="Your HME Wallet is already linked to this Seeds account. Here's how to sign in." eyebrow="Account reminder" title="Your wallet already has a Seeds account." footer="security">
      <P>Hi {p.name}, someone with your HME Wallet just tried to link it to a different Seeds account. A wallet can belong to one Seeds account only, and yours belongs to this one.</P>
      <Details rows={[["Account", p.accountName], ["Sign in with", p.signInWith]]} />
      <Cta href={`${SITE}/auth`}>Sign in to Seeds</Cta>
      <Note tone="warn">If that wasn't you, someone may have your phone or wallet: open Seeds, go to Account → Security and stop Seeds' access to the wallet, then contact support@honest.money. Seeds will never ask for your recovery phrase.</Note>
    </Layout>
  );
}
