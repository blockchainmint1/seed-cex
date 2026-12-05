# Seeds — plain-English AI setting explanations

## Summary and implementation version
Implementation commit: **9c492e7** (`Explain Seeds AI settings in plain English`). Bobby asked for the three Seeds AI plan-builder settings to explain themselves instead of relying on technical labels.

A circled question mark now sits beside **Rebalance band %**, **Trading cost %** and **Fresh-data slice %**. Mouseover opens the relevant explanation; keyboard users can focus the button and press Enter; a phone tap opens it persistently until an outside tap or Escape. The examples use the existing starter values: a 5-point rebalance band, $2.50 assumed cost per $1,000 moved at 0.25%, and an older-70%/newest-30% playbook check.

## Scope and safety
- Browser presentation and explanatory copy only.
- No plan settings, calculation engine, playbook ranking, prices, server functions, database tables, permissions, sign-in, approvals, stored keys or send paths changed.
- No new data is collected, stored or transmitted. The popups use the existing local Popover component and semantic brand tokens.
- Rebalance help correctly describes percentage-point distance from target and 0 as every scheduled check. Trading-cost copy explicitly says this is a test assumption, never a Seeds trade fee. Fresh-data copy accurately limits the older/newer rule-selection description to Find my playbook.
- No member records, approvals or coins were accessed or changed during verification.

## Changed files
- `src/components/ai/PlanBuilder.tsx` — explanations for the three requested fields.
- `src/components/ai/ui.tsx` — reusable optional field explanation, with hover, keyboard and persistent touch behavior and timer cleanup.
- `roadmap.md` — verification record and remaining audit gate.

## Verification performed
- Public `/ai` loaded signed out at 1204×930; each of the three visible popups was opened by mouse, its text checked, bounding box measured and screenshot inspected.
- Trading cost opened using keyboard Enter; Escape dismissal checked. An initial focus-reopen issue was removed and the final behavior rerun successfully.
- Phone check at 390×844 with touch: Fresh-data popup stayed visible after 700 ms, fit within the viewport, and closed on an outside tap. Horizontal document overflow measured 0.
- No browser console or page errors in the final run.
- `bun test src/lib/ai/plan.test.ts src/lib/ai/playbook.test.ts`: **43 passed, 0 failed**, 1,149 assertions.
- Latest preview build: **OK**. `git diff --check`: clean.

## Remaining gate / suggested auditor checks
Confirm this is presentation-only, the copy matches `src/lib/ai/plan.ts` and `playbook.ts`, popup dismissal cannot alter the adjacent numeric inputs, and no new data path exists. Independent third-party audit is still required before publication; no publication was performed.
