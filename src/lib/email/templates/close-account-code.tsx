import * as React from "react";
import { Details, Layout, Note, P } from "../components";

export type CloseAccountCodeProps = { name: string; code: string; minutes: number };

/** Code to close a Seeds account. Security email: always sent. */
export function CloseAccountCodeEmail(p: CloseAccountCodeProps) {
  return (
    <Layout preview={`Code to close your Seeds account: ${p.code}`} eyebrow="Close account" title={`Your code: ${p.code}`} footer="security">
      <P>Enter this code on Seeds only if you want to close your account. It ends in {p.minutes} minutes.</P>
      <Details rows={[["Code", <b key="c" style={{ fontSize: 22, letterSpacing: 4 }}>{p.code}</b>]]} />
      <P>Closing removes Seeds' access to your wallet and can't be undone. Your coins stay in your wallet.</P>
      <Note tone="warn">If you didn't ask for this, don't enter the code. Sign out of Honest.Money everywhere and contact support@honest.money.</Note>
    </Layout>
  );
}
