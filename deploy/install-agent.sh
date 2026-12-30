#!/bin/sh
# Offline installation from an operator-reviewed directory and SHA256SUMS.
set -eu
umask 077
: "${PACKAGE_DIR:?package directory}" "${PREFIX:?empty installation directory}" "${POLICY:?local policy file}"
case "$(uname -s)" in Linux) os=linux;; Darwin) os=macos;; *) exit 2;; esac
case "$(uname -m)" in arm64|aarch64) arch=aarch64;; x86_64) arch=x86_64;; *) exit 2;; esac
name=agent-$os-$arch
expected=$(awk -v n="$name" '$2==n { print $1 }' "$PACKAGE_DIR/SHA256SUMS")
if command -v sha256sum >/dev/null; then actual=$(sha256sum "$PACKAGE_DIR/$name"); else actual=$(shasum -a 256 "$PACKAGE_DIR/$name"); fi
test "${actual%% *}" = "$expected"
mkdir "$PREFIX"
install -m 700 "$PACKAGE_DIR/$name" "$PREFIX/agent"
install -m 600 "$POLICY" "$PREFIX/policy.json"
"$PREFIX/agent" --version
