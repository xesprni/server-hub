#!/bin/sh
# Entry with local providers and the storage-failure fixture. Never use with real credentials.
set -eu
umask 077
: "${CONTROL_KEY:?generate a random lab key}"
case "$1" in .local/*) ;; *) exit 2;; esac
case "${1#.local/}" in *[!a-zA-Z0-9_-]*|"") exit 2;; esac
test ! -L .local && test -s monitor-worker/build/index_bg.wasm
mkdir -p .local
mkdir "$1"
case "$CONTROL_KEY" in *[!a-f0-9]*) exit 2;; esac
test "${#CONTROL_KEY}" -eq 64
printf 'CONTROL_KEY=%s\n' "$CONTROL_KEY" > "$1/.dev.vars"
sed -e 's~main = .*~main = "../../tests/worker-entry.js"~' -e '/^\[build\]/d' -e '/^command/d' monitor-worker/wrangler.toml > "$1/wrangler.toml"
export WRANGLER_SEND_METRICS=false
wrangler d1 execute hub-history --local --config "$1/wrangler.toml" --persist-to "$1/store" --file monitor-worker/schema.sql
exec wrangler dev --local --ip 127.0.0.1 --config "$1/wrangler.toml" --port "${LAB_WORKER_PORT:-18787}" --inspector-port "${LAB_INSPECTOR:-19834}" --persist-to "$1/store"
