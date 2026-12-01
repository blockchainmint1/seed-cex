# Seeds: SW1–SW3 fixes (structural sweep 2026-12-01)

- Migration 0141: REVOKE INSERT, UPDATE, DELETE, TRUNCATE on trade_events, wallets and api_keys FROM anon, authenticated; service_role keeps ALL. Note: the live query before the fix showed full write privileges for **anon too** on all three tables, which is wider than the static read found (RLS still blocked it). After the fix the live check shows 0 write privileges.
- SW2: saveWallet / updateWalletAddresses / markWalletBackedUp (trading.functions.ts) now write via supabaseAdmin, still scoped to context.userId after requireSupabaseAuth, with the same zod input checks.
- SW3: api_keys was already written only through supabaseAdmin.
- Live check added to src/lib/privacy/public-reads.test.ts (has_table_privilege count must be 0). Privacy suite: 7 pass.
- IS1 not changed: it needs the wISK bridge to adopt a signature covering the nonce, method and path. ISK routing stays live=false until then.
