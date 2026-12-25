import * as React from "react";
import { Details, Layout, Note, P } from "../components";

export type SecurityCodeProps = {
  name: string;
  code: string;
  /** Finishes "Enter this code on Seeds to …", e.g. "confirm this email address". */
  purpose: string;
  minutes: number;
  /** The safest next step if they didn't ask for the code. */
  ifNotYou?: string;
};

/** A one-time code for a security check or to confirm an email address. Security email: always sent. */
export function SecurityCodeEmail(p: SecurityCodeProps) {
  return (
    <Layout preview={`Your Seeds code: ${p.code}`} eyebrow="Security code" title={`Your code: ${p.code}`} footer="security">
      <P>Enter this code on Seeds to {p.purpose}. It works once and ends in {p.minutes} minutes.</P>
      <Details rows={[["Code", <b key="c" style={{ fontSize: 22, letterSpacing: 4 }}>{p.code}</b>]]} />
      <Note tone="warn">If you didn't ask for this: {p.ifNotYou ?? "don't share the code. Sign out of Honest.Money everywhere and contact support@honest.money."} Seeds will never ask for this code by phone, chat or email.</Note>
    </Layout>
  );
}
