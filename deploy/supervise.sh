#!/bin/sh
# Only dedicated, operator-owned directories may contain the candidate and policy.
set -eu
umask 077
: "${STATE:?}" "${PREFIX:?}"
export HUB_SUPERVISED=1
current=$PREFIX/agent
if test -s "$STATE/current"; then current=$(cat "$STATE/current"); fi
pid=
stop_child(){
  test -n "$pid" || return 0
  kill -TERM "$pid" 2>/dev/null || true
  left=${STOP_WAIT:-5}
  while kill -0 "$pid" 2>/dev/null && test "$left" -gt 0; do
    sleep 1
    left=$((left-1))
  done
  if kill -0 "$pid" 2>/dev/null; then kill -KILL "$pid" 2>/dev/null || true; fi
  wait "$pid" 2>/dev/null || true
  pid=
}
trap 'stop_child; exit 0' TERM INT
ack() {
  printf '{"task":%s,"state":"%s"}\n' "$task" "$1" > "$STATE/upgrade-result.tmp"
  mv "$STATE/upgrade-result.tmp" "$STATE/upgrade-result"
}
while :; do
  rc=0
  "$current" "$PREFIX/policy.json" &
  pid=$!
  wait "$pid" || rc=$?
  pid=
  test "$rc" = 42 || exit "$rc"
  candidate=$(cat "$STATE/next")
  task=$(cat "$STATE/next-task")
  expected=$(cat "$STATE/next-digest")
  case "$task" in ''|*[!0-9]*) exit 2;; esac
  rm -f "$STATE/online" "$STATE/monitor-online"
  if command -v sha256sum >/dev/null; then actual=$(sha256sum "$candidate" || true); else actual=$(shasum -a 256 "$candidate" || true); fi
  if test ! -x "$candidate" || test "${actual%% *}" != "$expected"; then
    ack failed
    continue
  fi
  HUB_CANDIDATE=1 "$candidate" "$PREFIX/policy.json" &
  pid=$!
  n=0
  while test "$n" -lt "${UPGRADE_WAIT:-45}" && kill -0 "$pid" 2>/dev/null && test ! -s "$STATE/online"; do
    n=$((n+1))
    sleep 1
  done
  if test -s "$STATE/online" && kill -0 "$pid" 2>/dev/null; then
    printf '%s\n' "$candidate" > "$STATE/current.tmp"
    mv "$STATE/current.tmp" "$STATE/current"
    current=$candidate
    result=success
  else
    echo "upgrade failed, restarting last known good binary" >&2
    date -u >> "$STATE/upgrade-failures"
    result=failed
  fi
  stop_child
  ack "$result"
done
