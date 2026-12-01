# Wrapped-coin routing (TXC/ISK/ZCU via wTXC/wISK/wZCU Uniswap + Honest Money bridges)

- gap-rules.ts (pure, tested) decides Seeds book vs pool after bridge fees with a 1% minimum edge; gap.server.ts and gap.functions.ts are read-only display (shared cache, IP-capped on miss). Why: show the gap first; nothing moves coins.
- Real routing waits on each bridge's HMAC-signed, idempotent partner route (0% wrap/unwrap) and an audit; the member's own pocket stays sender and receiver. Why: no custody, no public 5% fee.
- Bridge calls go only through bridge-client.server.ts, signed by bridge-sign.ts (tested): fixed hosts in BRIDGES (ZCU → wzcu.zerochill.com, WZCU_SECRET), fresh nonce per call, seedsRef from bridgeRef(routeId, leg) so retries never make a second order or change the payout. Why: the bridge pays out to whatever address the first order names, so the ref and host must never vary.
