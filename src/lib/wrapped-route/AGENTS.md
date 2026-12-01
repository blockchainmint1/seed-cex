# Wrapped-coin routing (TXC/ISK/ZCU via wTXC/wISK/wZCU Uniswap + Honest Money bridges)

- gap-rules.ts (pure, tested) decides Seeds book vs pool after bridge fees with a 1% minimum edge; gap.server.ts and gap.functions.ts are read-only display (shared cache, IP-capped on miss). Why: show the gap first; nothing moves coins.
- Real routing waits on each bridge's HMAC-signed, idempotent partner route (0% wrap/unwrap) and an audit; the member's own pocket stays sender and receiver. Why: no custody, no public 5% fee.
- Bridge calls go only through bridge-client.server.ts, signed by bridge-sign.ts (tested): fixed hosts in BRIDGES (TXC → wtxc.texitcoin.org, WTXC_SECRET; ZCU → wzcu.zerochill.com, WZCU_SECRET), no redirect following, fresh nonce per call, seedsRef from bridgeRef(routeId, leg). TXC needs both dot-delimited HMACs; ZCU keeps its five-line body-hash HMAC. Why: retries must never create another order/change payout, and credentials must never reach a different host or protocol.
