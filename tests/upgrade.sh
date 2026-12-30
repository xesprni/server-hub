#!/bin/sh
# Exercise the local supervisor with two synthetic programs, without privileges.
set -eu
umask 077
export STATE="$PWD/.local/lab/upgrade-$$"
export PREFIX="$STATE/install"
export UPGRADE_WAIT=2
mkdir -p "$PREFIX"
printf '%s\n' '#!/bin/sh' 'if test -s "$STATE/upgrade-failures"; then echo restored; exit 0; fi' 'echo "$PREFIX/bad" > "$STATE/next"' 'exit 42' > "$PREFIX/agent"
printf '%s\n' '#!/bin/sh' 'exit 1' > "$PREFIX/bad"
chmod +x "$PREFIX/agent" "$PREFIX/bad"
echo 1 > "$STATE/next-task"
if command -v sha256sum >/dev/null; then sha256sum "$PREFIX/bad"; else shasum -a 256 "$PREFIX/bad"; fi | cut -d ' ' -f1 > "$STATE/next-digest"
deploy/supervise.sh
test -s "$STATE/upgrade-failures"
echo "PASS supervisor restored previous program"
