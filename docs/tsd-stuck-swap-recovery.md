# OP1 stuck TSD and swap recovery runbook

Status: prepared for independent auditor acceptance on 2026-12-12. This does not reopen TSD routes and does not authorize a replacement payment.

## Rules that cannot be skipped

1. Keep `TSD_ROUTE_APPROVAL_PAUSE` active. This runbook resolves existing records only.
2. Use the normal route/swap monitors first. A transient lookup failure is not an outcome.
3. Never infer non-delivery from elapsed time, an expired quote, an empty mempool, a missing RPC answer, or a failed rebroadcast.
4. Never clear a hash, signed bytes, nonce, approval, finality timestamp, fee snapshot, or evidence row.
5. Never sign a replacement while any earlier signed artifact exists.
6. Only the two narrow closures below are pre-authorized. Every other signed or ambiguous case stays held and needs authoritative chain/bridge evidence plus a separately reviewed resolution.
7. Run mutation SQL only as a reviewed service-role migration. If the `RETURNING` result is not exactly the intended single row, roll back. Do not run these member-identifiable queries into logs or chat.

## 1. Build the private case file

Substitute the route or swap id and expected member id. These queries deliberately return evidence metadata, not signed bytes.

```sql
SELECT id, user_id, parent_id, approval_origin, stage, direction, coin, coin_asset,
       amount_in, usdc_amount, bridge_order_id, bridge_deposit,
       tsd_txid, usdc_txid, swap_send_id, gas_txid,
       octet_length(tsd_raw) AS tsd_raw_bytes,
       octet_length(usdc_raw) AS usdc_raw_bytes,
       usdc_nonce, input_final_at, usdc_final_at, child_final_at,
       bridge_out_txid, fee_eth_hold, fee_txc_hold,
       working_until, checked_at, step_at, error
FROM public.tsd_routes
WHERE id = '00000000-0000-0000-0000-000000000000'::uuid
  AND user_id = '00000000-0000-0000-0000-000000000000'::uuid;

SELECT id, user_id, parent_id, status, from_asset, to_asset, amount_in,
       from_address, destination, txid, approve_txid, reset_txid, out_txid,
       signing_until, parent_working_until, created_at, checked_at, error
FROM public.swap_sends
WHERE id = '00000000-0000-0000-0000-000000000000'::uuid
  AND user_id = '00000000-0000-0000-0000-000000000000'::uuid;

SELECT swap_id, step, network, source_address, txid, nonce,
       octet_length(raw) AS raw_bytes, quote_expires_at,
       rebroadcast_at, created_at
FROM public.swap_payment_evidence
WHERE swap_id = '00000000-0000-0000-0000-000000000000'::uuid
ORDER BY created_at, step;
```

For a TSD parent, also enumerate every child and its artifacts:

```sql
SELECT s.id, s.status, s.from_asset, s.amount_in, s.txid, s.approve_txid,
       s.reset_txid, s.out_txid, s.signing_until, s.parent_working_until,
       e.step, e.network, e.nonce, e.quote_expires_at,
       octet_length(e.raw) AS raw_bytes, e.rebroadcast_at
FROM public.swap_sends s
LEFT JOIN public.swap_payment_evidence e ON e.swap_id = s.id
WHERE s.parent_id = '00000000-0000-0000-0000-000000000000'::uuid
ORDER BY s.created_at, e.created_at;
```

## 2. Let authoritative monitors resolve what they can

- `sending_tsd` with `tsd_txid`: the normal route worker checks Omni validity/confirmations and replays only the stored bytes while the bridge order is open. A confirmed invalid input may be closed by that worker. No manual finality timestamp is permitted.
- `swap_sent`: the normal worker re-reads the child and THORChain/Maya. `followLeg` records a confirmed failed input or a delivered/refunded outcome. A child labelled `failed` without authoritative chain proof stays open.
- Child lookup error: retry through the normal monitor after the provider recovers. Do not convert it to `failed`.
- `unknown` with a deposit hash or `step = 'txid'` evidence: the normal swap monitor checks the hash and may replay the exact stored bytes. Do not close it merely because its quote or signer lease expired.
- A permission/reset hash is not a deposit and does not prove a swap occurred. It still proves gas and nonce evidence that must be retained.

If these monitors cannot establish an outcome, continue to hold and escalate the private case file. No SQL in this runbook releases that signed capacity.

## 3. Permitted closure A: top-level permission-only `unknown` swap

This closes only a top-level operation with no deposit hash or deposit evidence. It leaves reset/approval evidence intact and warns the member that a token permission may remain and gas may already have been spent. A child swap is refused because its parent must be reconciled instead.

The expired signer condition fences the old worker. Since Seeds records every deposit before broadcasting it, absence of both deposit locations under these conditions means this code did not broadcast a deposit.

```sql
BEGIN;

WITH params AS (
  SELECT '00000000-0000-0000-0000-000000000000'::uuid AS swap_id,
         '00000000-0000-0000-0000-000000000000'::uuid AS member_id
), resolved AS (
  UPDATE public.swap_sends s
  SET status = 'failed',
      error = 'Team review: token permission evidence was retained, but no swap deposit was signed or broadcast. No replacement was sent.',
      updated_at = now()
  FROM params p
  WHERE s.id = p.swap_id
    AND s.user_id = p.member_id
    AND s.parent_id IS NULL
    AND s.status = 'unknown'
    AND s.txid IS NULL
    AND s.signing_until IS NOT NULL
    AND s.signing_until <= clock_timestamp()
    AND NOT EXISTS (
      SELECT 1 FROM public.swap_payment_evidence e
      WHERE e.swap_id = s.id AND e.step = 'txid'
    )
  RETURNING s.id, s.user_id, s.approve_txid, s.reset_txid
)
SELECT * FROM resolved;

-- Require exactly the intended row above; otherwise ROLLBACK.
COMMIT;
```

If it returns zero rows, the case is not eligible. Do not broaden the predicate.

## 4. Permitted closure B: unsigned `sending_tsd` route

This closes a route only before any TSD, USDC, gas, swap-child hash, or raw signed artifact exists. The route worker and every child signer must no longer hold a live lease. Any artifact makes the update return zero rows.

```sql
BEGIN;

WITH params AS (
  SELECT '00000000-0000-0000-0000-000000000000'::uuid AS route_id,
         '00000000-0000-0000-0000-000000000000'::uuid AS member_id
), resolved AS (
  UPDATE public.tsd_routes r
  SET stage = 'failed',
      working_until = NULL,
      error = 'Team review: no payment or signed artifact exists. The unused bridge order was left to expire; no replacement was sent.',
      updated_at = now(),
      checked_at = now()
  FROM params p
  WHERE r.id = p.route_id
    AND r.user_id = p.member_id
    AND r.stage = 'sending_tsd'
    AND r.tsd_txid IS NULL AND r.tsd_raw IS NULL
    AND r.usdc_txid IS NULL AND r.usdc_raw IS NULL
    AND r.gas_txid IS NULL AND r.swap_send_id IS NULL
    AND (r.working_until IS NULL OR r.working_until <= clock_timestamp())
    AND NOT EXISTS (
      SELECT 1 FROM public.swap_sends s
      WHERE s.parent_id = r.id
        AND (s.txid IS NOT NULL OR s.approve_txid IS NOT NULL OR s.reset_txid IS NOT NULL
             OR s.signing_until > clock_timestamp()
             OR EXISTS (SELECT 1 FROM public.swap_payment_evidence e WHERE e.swap_id = s.id))
    )
  RETURNING r.id, r.user_id, r.stage
)
SELECT * FROM resolved;

-- Require exactly the intended row above; otherwise ROLLBACK.
COMMIT;
```

If a bridge order was created, record its id in the team case and confirm it remains unused. Do not pay into it after closure.

## 5. Cases that must remain held

No generic manual `UPDATE` is authorized for:

- any route with `tsd_txid`, `usdc_txid`, `tsd_raw`, `usdc_raw`, `gas_txid`, or a child artifact;
- any swap with `txid` or `step = 'txid'` evidence;
- any child whose parent outcome is unresolved;
- a network-failed child without a final chain outcome;
- a bridge-paid/refunded claim without the corresponding order/payment evidence;
- hash-only historical operations or expired signed payloads;
- any of the three legacy routes (`9c702d28…`, `eb634964…`, `fc7d03c1…`), which need the owner’s separate LR1 decision.

For an EVM signed transaction, a nonce consumed by another canonical transaction is evidence for a specific reconciliation, not a blanket reason to mark every earlier hash failed. Identify the consuming transaction and its receipt. For TSD/UTXO, verify transaction inputs and the Omni outcome. Preserve the original evidence regardless.

## 6. Verify and communicate

1. Re-run the case queries and confirm every hash, byte length, nonce and finality field is unchanged except for an outcome established by the normal authoritative monitor.
2. Re-read the member’s computed holds through the application; a terminal label alone is not proof that holds should disappear.
3. Confirm no new swap/route was created and no payment was broadcast by the recovery action.
4. Add the admin actor, evidence references, before/after state and plain-English member message to the permanent team case.
5. Tell the member whether coins are still held, whether only permission gas was spent, and what happens next. Never promise that an uncertain payment will finish by itself.
