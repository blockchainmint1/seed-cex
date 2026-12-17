# billing

- Member plans: prices, access, reminder stages and top-up packs live only in plans.ts (tested). A checkout is one plan_invoices row whose id is the NectarPay order id (plan-<id>); a payment counts only after plans.server.ts re-reads the invoice from NectarPay (paid in full, same invoice, same order id) and confirm_plan_payment marks it paid and extends member_plans in one database step. Why: payment state never comes from the browser, and a repeated notice must never add a second period.
- Seeds never charges a plan automatically: renewals are checkouts the member starts; reminders (5 days, 1 day, due, paused) are claimed once each via claim_plan_reminder and sent from the minute job every 15 minutes. Features stay on for GRACE_DAYS after paid_until. Why: Bobby's rule — remind, never debit.
- Gate a paid feature only with hasPlan/activePlan on the stored member_plans row read on the server. Who may buy is planSaleStage (testers until Bobby opens it). Why: one switch, no browser-trusted plan.
- A payment for a lower plan while a higher one is paid up is stored as "extra", changes nothing and alerts the team. Why: a stale checkout must not downgrade anyone.
- Top-up packs are links to /p2p (?asset=TSD&spend=), never a Seeds sale. Why: Seeds must not sell or hold coins.
