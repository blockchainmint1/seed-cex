import * as React from "react";
import { Cta, Details, Layout, Note, P, SITE, usd, when } from "../components";

export type PlanReminderProps = { name: string; planName: string; stage: 1 | 2 | 3 | 4; paidUntil: string; timezone: string; monthly: number; yearly: number };

export const planReminderSubject = (p: Pick<PlanReminderProps, "planName" | "stage">) =>
  p.stage === 4 ? `Your Seeds ${p.planName} plan is paused`
    : p.stage === 3 ? `Your Seeds ${p.planName} plan is due today`
    : p.stage === 2 ? `Your Seeds ${p.planName} plan renews tomorrow`
    : `Your Seeds ${p.planName} plan renews in 5 days`;

export function PlanReminderEmail(p: PlanReminderProps) {
  const date = when(p.paidUntil, p.timezone);
  const title = p.stage === 4 ? `Your ${p.planName} plan is paused.` : p.stage === 3 ? `Your ${p.planName} plan is due today.` : `Time to renew your ${p.planName} plan.`;
  return (
    <Layout preview={planReminderSubject(p)} eyebrow="Plan reminder" title={title} footer="transactional">
      {p.stage === 4 ? (
        <P>Hi {p.name}, your Seeds {p.planName} plan ran out on {date} and its features are now paused. Nothing was charged. Renew any time to switch them back on.</P>
      ) : p.stage === 3 ? (
        <P>Hi {p.name}, your Seeds {p.planName} plan ran out on {date}. Your plan features keep working for 3 more days while you renew.</P>
      ) : (
        <P>Hi {p.name}, your Seeds {p.planName} plan is paid until {date}. Seeds never charges you automatically, so renewing is up to you.</P>
      )}
      <Details rows={[
        ["Plan", `Seeds ${p.planName}`],
        ["Another month", usd(p.monthly)],
        ["13 months (pay for 12, 1 free)", usd(p.yearly)],
      ]} />
      <Cta href={`${SITE}/account/billing`}>Renew my plan</Cta>
      <Note>You pay in crypto through NectarPay. If you don't renew, nothing is charged and your coins are not touched.</Note>
    </Layout>
  );
}
