#!/bin/sh
# Install a private copy per service. Adjacent settings and artifacts must be
# maintained locally, outside every Agent file root. Inputs are identifiers only.
set -eu
umask 077
cd "$(dirname "$0")"
. ./service.conf
case "$NAME" in ''|-*|*[!a-zA-Z0-9._-]*) exit 2;; esac
running() {
 case "$RUNTIME" in
 docker|podman) "$RUNTIME" inspect -f '{{.State.Running}}' "$NAME" | grep -qx true ;;
 compose) docker compose -p "$PROJECT" -f "$BASE/compose.yaml" ps --status running --services "$NAME" | grep -Fxq "$NAME" ;;
 systemd) systemctl is-active --quiet "$NAME" ;;
 launchd) launchctl print "$DOMAIN/$NAME" | grep -q 'state = running' ;;
 *) exit 2 ;;
 esac
}
status() {
 if test ! -f "$BASE/current"; then echo absent; return; fi
 running
 case "$RUNTIME" in
 docker|podman) "$RUNTIME" inspect -f '{{.Config.Image}}' "$NAME" | grep -Fxq "$IMAGE@sha256:$(cat "$BASE/current")" ;;
 systemd|launchd) verify "$BASE/program" "$(cat "$BASE/current")" ;;
 esac
 cat "$BASE/current"
}
verify() {
 if command -v sha256sum >/dev/null; then value=$(sha256sum "$1"); else value=$(shasum -a 256 "$1"); fi
 test "${value%% *}" = "$2"
}
prepare() {
 case "$RUNTIME" in
 docker|podman) "$RUNTIME" image inspect "$IMAGE@sha256:$1" >/dev/null ;;
 compose) test -f "$BASE/compose.yaml"; docker image inspect "$IMAGE@sha256:$1" >/dev/null ;;
 systemd|launchd) verify "$BASE/artifacts/$1" "$1" ;;
 *) exit 2 ;;
 esac
}
switch_to() {
 prepare "$1"
 case "$RUNTIME" in
 docker|podman)
   # Dedicated stateless containers only. Preserve volumes.
   if "$RUNTIME" container inspect "$NAME" >/dev/null 2>&1; then
     "$RUNTIME" stop "$NAME"
     "$RUNTIME" rm "$NAME"
   fi
   "$RUNTIME" run -d --name "$NAME" --read-only --cap-drop ALL --security-opt no-new-privileges "$IMAGE@sha256:$1" >/dev/null ;;
 compose)
   HUB_IMAGE="$IMAGE@sha256:$1" docker compose -f "$BASE/compose.yaml" -p "$PROJECT" up --no-deps --no-build --pull never -d "$NAME" ;;
 systemd|launchd)
   install -m 755 "$BASE/artifacts/$1" "$BASE/program.new"
   mv "$BASE/program.new" "$BASE/program"
   if test "$RUNTIME" = systemd; then systemctl restart "$NAME"; else launchctl kickstart -k "$DOMAIN/$NAME"; fi ;;
 esac
 printf '%s\n' "$1" > "$BASE/current.new"
 mv "$BASE/current.new" "$BASE/current"
}
case "$1" in
 status) status; exit ;;
 logs) tail -n 100 "$BASE/service.log"; exit ;;
 start|stop|restart) if test "$RUNTIME" = compose; then docker compose -p "$PROJECT" -f "$BASE/compose.yaml" "$1" "$NAME"; else launchctl kickstart -k "$DOMAIN/$NAME"; fi; exit ;;
esac
case "$2$3" in *[!a-zA-Z0-9._-]*) exit 2;; esac
case "$1" in
 check) test "$(status)" = "$3"; prepare "$2"; if test "$3" != absent; then prepare "$3"; fi ;;
 apply) test "$(status)" = "$3"; switch_to "$2" ;;
 restore) test "$3" != absent; switch_to "$3" ;;
 *) exit 2 ;;
esac
