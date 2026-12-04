# Trade issues (Admin → Team issues, Admin → Lessons)

- Case files come only from diagnose.ts (pure, tested): cause, plain summary, next step and the one safe action (ask_to_finish / call_off / wait / review). The server rebuilds the case from the database before any action. Why: customer service must read one paragraph, and an action must never trust the browser's copy.
- Ask to finish (finish.server.ts) sends the owing member ONE fresh trade_leg approval (meta.finish_request="1", 24 h) for exactly the owed side; only when they approve does resumeFinishRequest CAS the trade disputed→both_funded and hand it to advanceOne, which sends through the normal claim/evidence/approval checks. Never reset, reuse or clear old approvals; refused for frozen payers, unconfirmed or vanished payments. Why: no coins leave a pocket without the owner's own tap.
- Call off only when no escrow and no approval has a txid. Why: nothing may be owed.
- Every held trade's detected cause is stored in trade_issue_causes (server-only); the team confirms/corrects it; /admin/lessons groups 90 days of failed trades by cause. Why: Bobby — learn from every trade that went wrong; a repeating cause is an app bug.
