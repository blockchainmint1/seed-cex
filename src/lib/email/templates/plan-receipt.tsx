import * as React from "react";
import { Cta, Details, Layout, P, SITE, usd, when } from "../components";

export type PlanReceiptProps = { name: string; planName: string; term: string; amount: number; paidUntil: string; timezone: string };

export function PlanReceiptEmail(p: PlanReceiptProps) {
  return (
    <Layout preview={`Your Seeds ${p.planName} plan is paid until ${when(p.paidUntil, p.timezone)}.`} eyebrow="Receipt" title={`Your ${p.planName} plan is active.`} footer="transactional">
      <P>Hi {p.name}, thank you. We received your payment and your plan is on.</P>
      <Details rows={[
        ["Plan", `Seeds ${p.planName}`],
        ["Paid for", p.term],
        ["Amount", usd(p.amount)],
        ["Paid until", when(p.paidUntil, p.timezone)],
      ]} />
      <Cta href={`${SITE}/account/billing`}>Open billing</Cta>
      <P muted>Seeds never charges you automatically. We'll remind you before this date, and you choose whether to renew.</P>
    </Layout>
  );
}
