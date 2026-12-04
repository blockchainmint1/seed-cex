# Across preparation

- Across uses the current v1 capabilities/quotes API; route metadata must match exact chain/address and amounts use discovered decimals. Why: legacy Swap API contracts and native sentinels differ.
- Quotes are display-only and never selectable for sending; no provider actions, order IDs or authorization payloads reach the browser. Why: access, independently pinned attestation signer/action validation, reservations, approval binding, exact-byte recovery and payout verification must be completed and audited before enabling transfers.
- Payout and every refund target must be the same EVM pocket; zero Seeds fee and the shared $3 Ethereum input-value minimum remain enforced on previews. Why: a new provider must not change the member's money rules.