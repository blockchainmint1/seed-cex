#!/usr/bin/env bash
# Runs the P2P emergency-release real-database suite
# (src/lib/p2p-release-database.test.ts) against a disposable LOCAL PostgreSQL.
# Never point this at the Cloud database: the suite drops and rebuilds schema public.
#
# Two sandbox quirks this works around:
#  - the postgres binary looks for server plugins in /usr/lib, which is read-only here,
#    so the plugins are staged in /tmp/pglib and mounted there in a private namespace;
#  - postgres refuses to run as root, so the namespace drops the server to uid 1000.
set -euo pipefail

PGDATA=/tmp/pgdata
PGSOCK=/tmp/pgsock
PGLIB=/tmp/pglib
MAIN=/nix/store/3480mhyhc4fzfja456k38yj2z9hg42ix-postgresql-18.7/lib
LIB=/nix/store/22lrfad3g1ihjxvwjjcxnfxxi5z1mdvy-postgresql-18.7-lib/lib

# Stop a server left over from a previous run so the new one can take the port.
pkill -f "postgres -D $PGDATA" 2>/dev/null || true
for _ in $(seq 1 20); do
  psql "postgres://nobody@127.0.0.1:55432/postgres?sslmode=disable" -tAc 'select 1' >/dev/null 2>&1 || break
  sleep 1
done

rm -rf "$PGLIB" "$PGDATA" "$PGSOCK" /tmp/pg.log
mkdir -p "$PGLIB" "$PGDATA" "$PGSOCK"
cp -aL "$MAIN"/. "$PGLIB"/ 2>/dev/null || true
cp -aL "$LIB"/. "$PGLIB"/ 2>/dev/null || true
touch /tmp/pg.log
chown lovable "$PGDATA" "$PGSOCK" /tmp/pg.log

cat > /tmp/pginner.sh <<'INNER'
set -e
initdb -D /tmp/pgdata -U nobody --auth=trust -E UTF8
pg_ctl -D /tmp/pgdata -l /tmp/pg.log -o '-p 55432 -k /tmp/pgsock -c listen_addresses=127.0.0.1' start
INNER

unshare -U -m \
  --map-users=0:0:1 --map-users=1000:1000:1 \
  --map-groups=0:0:1 --map-groups=1000:1000:1 \
  bash -c '
    set -e
    mount --bind /tmp/pglib /usr/lib
    exec setpriv --reuid=1000 --regid=1000 --clear-groups env HOME=/tmp bash /tmp/pginner.sh
  '

for _ in $(seq 1 40); do
  psql "postgres://nobody@127.0.0.1:55432/postgres?sslmode=disable" -tAc 'select 1' >/dev/null 2>&1 && break
  sleep 1
done
psql "postgres://nobody@127.0.0.1:55432/postgres?sslmode=disable" \
  -c 'CREATE DATABASE nobody' >/dev/null 2>&1 || true

TP1_LOCAL_TEST_URL="postgres://nobody@127.0.0.1:55432/nobody?sslmode=disable" \
  bun test src/lib/p2p-release-database.test.ts
