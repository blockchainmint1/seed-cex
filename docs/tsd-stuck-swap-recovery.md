# OP1 stuck TSD and swap recovery runbook

Status: prepared for independent auditor acceptance on 2026-12-12. This does not reopen TSD routes and does not authorize a replacement payment.

## Rules that cannot be skipped

1. Keep `TSD_ROUTE_APPROVAL_PAUSE` active. This runbook resolves existing records only.
2. Use the normal route/swap monitors first. A transient lookup failure is not an outcome.
3. Never infer non-delivery from elapsed time, an expired quote, an empty mempool, a missing RPC answer, or a failed rebroadcast.
4. Never clear a hash, signed bytes, nonce, approval, finality timestamp, fee snapshot, or evidence row.
5. Never sign a replacement while any earlier signed artifact exists.
6. Only the two narrow closures below are pre-authorized. Every other signed or ambiguous case stays held and needs authoritative chain/bridge evidence plus a separately reviewed resolution.
7. Run only the reviewed `admin_close_unsigned_*` functions from a service-role session. Each returns the single affected record or raises without changing an ineligible record. Record the invocation and result in the private team case. Never put real member or route identifiers in a migration, chat or public log.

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
- `swap_sent`: the normal worker re-reads the child and THORChain/Maya. `followLeg` records a confirmed failed input or a delivered/refunded outcome. A failed child closes its parent automatically only when its deposit, permission, reset and payout hashes are all absent, its evidence count is exactly zero and no signer is live: a buy becomes `kept_usdc`; a sell becomes `failed`. Only after that parent closure, the normal capacity reconciliation releases every remaining parent hold; a successful empty evidence answer counts as zero, while an unreadable answer releases nothing. Any artifact, live signer or failed evidence lookup keeps the parent held. Legacy routes are excluded and remain subject to the owner's separate LR1 decision.
- Child lookup error: retry through the normal monitor after the provider recovers. Do not convert it to `failed`.
- `unknown` with a deposit hash or `step = 'txid'` evidence: the normal swap monitor checks the hash and may replay the exact stored bytes. Do not close it merely because its quote or signer lease expired.
- A permission/reset hash is not a deposit and does not prove a swap occurred. It still proves gas and nonce evidence that must be retained.

If these monitors cannot establish an outcome, continue to hold and escalate the private case file. No SQL in this runbook releases that signed capacity.

## 3. Permitted closure A: top-level permission-only `unknown` swap

This closes only a top-level operation with no deposit hash or deposit evidence. It leaves reset/approval evidence intact and warns the member that a token permission may remain and gas may already have been spent. A child swap is refused because its parent must be reconciled instead.

The expired signer condition fences the old worker. Since Seeds records every deposit before broadcasting it, absence of both deposit locations under these conditions means this code did not broadcast a deposit.

```sql
SELECT public.admin_close_unsigned_swap(
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-0000-0000-000000000000'::uuid
);
```

Run this only in the reviewed service-role session, substituting the private case's swap id and expected member id. The function returns the single closed record or raises without changing an ineligible record. Record the invocation and result privately. Do not broaden the predicate.

## 4. Permitted closure B: unsigned `sending_tsd` route

This closes a non-legacy route only before any TSD, USDC, gas, swap-child hash, or raw signed artifact exists. The route worker and every child signer must no longer hold a live lease. Any artifact makes the function raise without changing the route.

```sql
SELECT public.admin_close_unsigned_route(
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-0000-0000-000000000000'::uuid
);
```

Run this only in the reviewed service-role session, substituting the private case's route id and expected member id. The function returns the single closed record or raises without changing an ineligible record. Record the invocation and result privately. If a bridge order was created, record its id in the team case and confirm it remains unused. Do not pay into it after closure.

## 4A. Permitted reconciliation C: artifact-free terminal legacy route

This is limited to an already-`failed` legacy route whose route and children have no payment hashes, signed bytes, payment evidence, approvals, live workers or active reserves. It preserves the original stop reason, adds a review-complete note and leaves the stage `failed`. Only `error`, `working_until`, `checked_at` and `updated_at` may change; every other route and child field must remain identical. It does not release a reserve, alter evidence, invent finality, retry a bridge order or create a replacement payment. Any ambiguous condition makes it raise without changing the route.

```sql
SELECT public.admin_reconcile_legacy_failed_route(
  '00000000-0000-0000-0000-000000000000'::uuid,
  '00000000-0000-0000-0000-000000000000'::uuid
);
```

Keep this SQL outside migrations until installation is separately approved. Do not install or invoke it until both the auditor and Bobby explicitly approve the reviewed version. Installation must run the whole script atomically with a runner that stops on errors, followed by an effective-privilege check. Invoke it from a service-role session with one private case's route id and expected member id, and record the invocation and result privately. It must not be invoked merely because the code was published. A route with any artifact, direct or referenced approval, active reserve or uncertain child remains in its existing state for separate evidence-led review.

Before each invocation, run both LR3 provenance checks with the private route id and record the result in the case file. A non-zero count means the historical route was an AI or DEX leg, not a standalone route; certify it only after reading the linked parent and confirming it is terminal. These checks are deliberately outside the cleared function so its reviewed bytes and hash do not change.

```sql
SELECT count(*) FROM public.ai_plan_moves WHERE route_id = '<private route id>';
SELECT count(*) FROM public.dex_swaps WHERE tsd_route_id = '<private route id>';
```

The 2026-12-13 live re-read found 17 failed DEX parents (F05–F14 and F17–F23), one failed AI parent (F24), and no back-reference for F01–F04, F15 or F16. Re-read immediately before every invocation; do not rely on that historical classification if a count changes.

Installation and invocation completed on 2026-12-13 after the auditor's package-49 clearance and Bobby's explicit approval. Migration 0225 installed the reviewed function atomically; the transaction-control wrapper in the prepared script was supplied by the migration runner, leaving the function statements unchanged. Effective privileges were verified: anon false, authenticated false and service_role true. Immediately before invocation, all 24 target routes still had no active holds, all 17 linked DEX swaps and the one linked AI move were failed, and six routes had no back-reference. The AI plan itself remains live; the terminal object for this historical leg is its failed move, and later moves were skipped. One service-role statement invoked the function for all 24 eligible cases and returned 24 successful results. Post-check: 24 reviewed, zero unreviewed, all still `failed`, zero payment/finality artifacts, zero live worker leases and zero active holds. No coin movement, resend, refund, approval or balance adjustment occurred. The prepared script remains unchanged as the reviewed source artifact; this paragraph is the private operational completion record.

## 4B. Automatic closure of an abandoned signer (SS1, 2026-12-16)

The swap monitor now calls `close_expired_swap_signers(member)` before reading a member's swaps. A step still `signing` whose owned signer lease ended more than five minutes ago is closed by the database: `failed` only when it has no deposit, permission or reset hash and no payment evidence; otherwise `unknown`, which stays held under this runbook. The function locks each row before deciding, never sends, never releases a reserve and never alters evidence. A `failed` artifact-free child then closes its parent through the existing OP1 rule in section 2. Do not invoke it by hand except for a recorded private case approved by the owner.

Completed case, 2026-12-16 (owner-approved before auditor review): one standalone buy route had sat in `swap_sent` for 26 hours behind a child whose signer lease expired 86 seconds after creation with no hash and zero evidence rows. Ethereum showed the pocket's latest and pending transaction counts equal, zero router allowance and the bridged USDC still present. One service-role invocation returned 1; the published worker then moved the parent to `kept_usdc` and released its USDC and fee holds through normal reconciliation. No coin moved.

## 5. Cases that must remain held

No generic manual `UPDATE` is authorized for:

- any route with `tsd_txid`, `usdc_txid`, `tsd_raw`, `usdc_raw`, `gas_txid`, or a child artifact;
- any swap with `txid` or `step = 'txid'` evidence;
- any child whose parent outcome is unresolved;
- a failed child with any hash, any payment evidence, a live signer, or an unreadable evidence answer;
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
