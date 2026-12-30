#!/bin/sh
# Set STATE to the policy's private state directory. Run as the service user.
set -eu
umask 077
: "${STATE:?}" "${PREFIX:?}"
export HUB_SUPERVISED=1
current=$PREFIX/agent
if test -s "$STATE/current"; then current=$(cat "$STATE/current"); fi
trap 'kill "$pid" 2>/dev/null || true; exit 0' TERM INT
while :; do
  rc=0
  "$current" "$PREFIX/policy.json" &
  pid=$!
  wait "$pid" || rc=$?
  test "$rc" = 42 || exit "$rc"
  candidate=$(cat "$STATE/next")
  test -x "$candidate"
  rm -f "$STATE/online"
  "$candidate" "$PREFIX/policy.json" &
  pid=$!
  n=0
  while test "$n" -lt "${UPGRADE_WAIT:-45}" && kill -0 "$pid" 2>/dev/null && test ! -s "$STATE/online"; do
    n=$((n+1))
    sleep 1
  done
  if test -s "$STATE/online" && kill -0 "$pid" 2>/dev/null; then
    printf '%s\n' "$candidate" > "$STATE/current.tmp"
    mv "$STATE/current.tmp" "$STATE/current"
    # Restart through the regular path so future upgrades use the same supervisor.
    kill "$pid" 2>/dev/null || true
    wait "$pid" || true
    current=$candidate
  else
    kill "$pid" 2>/dev/null || true
    wait "$pid" || true
    echo "upgrade failed, restarting last known good binary" >&2
    date -u >> "$STATE/upgrade-failures"
  fi
done
