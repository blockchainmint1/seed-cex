# Auditor note: one-tap TSD → ISK switched on (Dec 2 2026)

- wISK (snapshot 91fa406a) now requires both `x-seeds-signature` = HMAC(ts.body) and `x-seeds-request-signature` = HMAC(ts.nonce.METHOD.path.body), plus single-use nonce (IS1).
- Seeds `bridge-sign.ts`: ISK now sends the same two HMACs as TXC. Test pins the exact request-signature string.
- `chain-rules.ts`: `WRAPPED_NATIVES.ISK.live = true`. Same orchestrator/guards as audited TSD→TXC; still testers-only (WRAPPED_CHAIN_TESTERS_ONLY); 10 ISK bridge minimum.
- Live check: signed GET for a non-existent order returned 404 not_found (auth accepted, no order, no coins).
- Tests: wrapped-route + swap suites 93 pass.
