# HME Sentinel receiving side

- A verified Sentinel notice (SNS-signed, the one configured topic, app "seeds", known type) is recorded once per source topic + app + cutoff id + notice type by record_sentinel_notice (migration 0284), which opens the trading pause in the same transaction. The alarm page answers 200 only after the team message was sent and marked; anything else answers 503 so SNS delivers again. Why: a repeated delivery must not message or pause twice, and a failed attempt must not lose a cutoff.
- While any pause is open, orderGateProblem refuses new orders and matching (sentinelPauseProblem). A pause read that fails or throws also refuses. Why: Sentinel has cut the keys, so orders placed now could not settle; unknown is treated as paused.
- No notice reopens trading. Only an admin with a fresh code lifts the pause, with a written reason (liftSentinelPause → lift_sentinel_pauses, role re-checked in the database). Lifting changes nothing in AWS. Why: Sentinel sends no all-clear, and reopening is a human decision.
- Notices and pauses are history: no deletes, a notice body never changes, a lifted pause never reopens (triggers). Nothing in this folder touches a key, an order row, a trade or a link, and nothing erases sealed keys.
- Database checks: scripts/sentinel-pause-db-test.sql against a throwaway local PostgreSQL only.
