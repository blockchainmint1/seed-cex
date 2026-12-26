#!/usr/bin/env bash
# Runs every database-backed test suite, each on a newly created database, and prints one line per
# suite. These suites are skipped by a plain `bun test`, so a handoff must quote this output too.
#
# Needs a disposable local PostgreSQL that the role "nobody" can use without a password:
#   port 55432 for every suite except order-close, which expects a second server on port 55433.
# Never point this at a real database: every suite drops and rebuilds the schema it uses.
#
# Usage: scripts/run-database-suites.sh            (file order)
#        scripts/run-database-suites.sh reverse    (reverse order, to catch order dependence)
set -u
cd "$(dirname "$0")/.."
HOST=127.0.0.1
SUITES=(
  "TP1_LOCAL_TEST_URL 55432 mirror_test src/lib/p2p-mirror-database.test.ts"
  "TP1_LOCAL_TEST_URL 55432 tp1_races src/lib/xchain/tsd-database-races.test.ts"
  "TP1_LOCAL_TEST_URL 55432 mirror_test src/lib/spend-expiry-database.test.ts"
  "TP1_LOCAL_TEST_URL 55432 tp1_release src/lib/p2p-release-database.test.ts"
  "TP1_LOCAL_TEST_URL 55432 tp1_signed src/lib/utxo/signed-inputs-database.test.ts"
  "TP1_LOCAL_TEST_URL 55432 tp1_replace src/lib/trade-issues/replace-dead-database.test.ts"
  "TP1_LOCAL_TEST_URL 55432 tp1_close src/lib/trade-issues/close-unpayable-database.test.ts"
  "BTC_LOCAL_TEST_URL 55432 btctest src/lib/btc/native-market-database.test.ts"
  "COIN_LOCAL_TEST_URL 55432 seedscoin_test src/lib/coin-waitlist-database.test.ts"
  "PLAN_LOCAL_TEST_URL 55432 seedsplan_test src/lib/billing/plans-database.test.ts"
  "PLAN_LOCAL_TEST_URL 55432 seedsplan_test src/lib/billing/plan-grants-database.test.ts"
  "BUNDLE_LOCAL_TEST_URL 55432 seedsbundle_test src/lib/billing/bundle-seller-database.test.ts"
  "PIN_LOCAL_TEST_URL 55432 seedspin_test src/lib/approval-pin/team-reset-database.test.ts"
  "ADMIN_TOTALS_LOCAL_TEST_URL 55432 seedsadmin_test src/lib/admin-overview-database.test.ts"
  "EMAIL_LOCAL_TEST_URL 55432 seedsemail_test src/lib/email-campaign-database.test.ts"
  "ORDER_CLOSE_LOCAL_TEST_URL 55433 nobody src/lib/order-close-reason-database.test.ts"
)
if [ "${1:-}" = "reverse" ]; then
  REVERSED=()
  for ((i=${#SUITES[@]}-1; i>=0; i--)); do REVERSED+=("${SUITES[$i]}"); done
  SUITES=("${REVERSED[@]}")
fi
failed=0
for entry in "${SUITES[@]}"; do
  read -r var port db file <<<"$entry"
  if ! pg_isready -q -h "$HOST" -p "$port"; then
    printf '%-58s NOT RUN (no server on port %s)\n' "$file" "$port"; failed=1; continue
  fi
  if [ "$db" != "nobody" ]; then
    psql -q -h "$HOST" -p "$port" -U nobody -d postgres -c "DROP DATABASE IF EXISTS $db" -c "CREATE DATABASE $db" >/dev/null 2>&1 \
      || { printf '%-58s NOT RUN (could not create database %s)\n' "$file" "$db"; failed=1; continue; }
  fi
  out=$(env "$var=postgres://nobody@$HOST:$port/$db" bun test "$file" 2>&1)
  pass=$(printf '%s\n' "$out" | awk '$2=="pass"{print $1}' | tail -1)
  fail=$(printf '%s\n' "$out" | awk '$2=="fail"{print $1}' | tail -1)
  skip=$(printf '%s\n' "$out" | awk '$2=="skip"{print $1}' | tail -1)
  printf '%-58s %s passed, %s failed, %s skipped\n' "$file" "${pass:-0}" "${fail:-?}" "${skip:-0}"
  if [ "${fail:-1}" != "0" ] || [ "${pass:-0}" = "0" ]; then
    failed=1
    printf '%s\n' "$out" | grep -E "^\(fail\)|error:" | head -5 | cut -c1-220
  fi
done
exit $failed
