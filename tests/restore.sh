#!/bin/sh
# Uses only the explicitly named local disposable PostgreSQL container.
set -eu
umask 077
: "${LAB_DB:?local test container name required}"
python3 tests/isolated.py
case "$LAB_DB" in hub-lab-layer-*) ;; *) exit 2;; esac
inside() { docker --context "${LAB_CONTEXT:-default}" exec -i "$LAB_DB" "$@"; }
saved=restore_$$
python3 tests/restore_event.py hub ".local/lab/$saved.event"
mkdir -p .local/lab
inside pg_dump -U postgres -Fc hub >".local/lab/$saved.dump"
inside createdb -U postgres "$saved"
inside pg_restore --exit-on-error -U postgres -d "$saved" <".local/lab/$saved.dump"
# Restored objects keep their owners. Reconcile database-level ACLs on the new target.
DATABASE_URL="${DATABASE_URL%/*}/$saved" BOOTSTRAP_DATABASE_URL="${LAB_OWNER_URL%/*}/$saved" target/debug/hub-api migrate
for table in principals roles sessions audit hosts instances tasks artifacts releases subscriptions nodes reports usage metric_1h archive_cursors machines resets policies locks file_transfers transfer_steps upgrades incidents command_keys monitor_settings quota_events live_events; do
 query="select count(*),md5(string_agg(md5(row_to_json(t)::text),',' order by md5(row_to_json(t)::text))) from $table t"
 original=$(inside psql -U postgres -d hub -Atc "$query")
 copy=$(inside psql -U postgres -d "$saved" -Atc "$query")
 test "$original" = "$copy" || { echo "mismatch $table";exit 1; }
 echo "verified $table ${copy%%|*}"
done
echo "$saved restored"
python3 tests/restore_event.py "$saved" ".local/lab/$saved.event"
