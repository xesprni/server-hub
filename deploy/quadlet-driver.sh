#!/bin/bash
# Local update adapter for ONE preinstalled Quadlet with an exclusive, never-pulled alias.
# No unit installation, system-wide reload, registry access or edits to the definition.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
. ./service.conf
[[ "$NAME" =~ ^[a-z0-9]+(([._]|__|-+)[a-z0-9]+)*\.service$ ]] || exit 2
[[ "$CONTAINER" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]] || exit 2
[[ "$BASE" = /* && -d "$BASE" && ! -L "$BASE" && "$RUNTIME" = quadlet ]] || exit 2
[[ "$QUADLET_FILE" = /* && -f "$QUADLET_FILE" && ! -L "$QUADLET_FILE" ]] || exit 2
alias_ref="localhost/server-hub/${NAME%.service}:managed"
# Only a single, unambiguous literal image and name are accepted.
test "$(grep -E '^[[:space:]]*Image[[:space:]]*=' "$QUADLET_FILE")" = "Image=$alias_ref"
test "$(grep -E '^[[:space:]]*ContainerName[[:space:]]*=' "$QUADLET_FILE")" = "ContainerName=$CONTAINER"
test "$(grep -E '^[[:space:]]*Pull[[:space:]]*=' "$QUADLET_FILE")" = "Pull=never"
unit() {
  case "${DOMAIN:-system}" in
    system) systemctl "$@" "$NAME" ;;
    user) systemctl --user "$@" "$NAME" ;;
    *) exit 2 ;;
  esac
}
digest(){ [[ "$1" =~ ^[a-f0-9]{64}$ ]] || exit 2; }
image_id(){
  local result
  result=$(podman image inspect -f '{{.Id}}' "$1")
  digest "${result#sha256:}"; printf '%s\n' "${result#sha256:}"
}
status(){
  local current actual
  if ! unit is-active >/dev/null; then
    local details rc
    details=$(unit show -p LoadState,ActiveState,Job) || return 1
    grep -qx 'LoadState=loaded' <<<"$details" || return 1
    grep -qx 'ActiveState=inactive' <<<"$details" || return 1
    if grep -E '^Job=.' <<<"$details" | grep -qv '^Job=0$'; then return 1; fi
    if podman container exists "$CONTAINER"; then
      test "$(podman inspect -f '{{.State.Status}}' "$CONTAINER")" = exited || return 1
    else
      rc=$?
      test "$rc" = 1 || return 1
    fi
    echo stopped
    return
  fi
  current=$(image_id "$alias_ref") || return 1
  actual=$(podman inspect -f '{{.Image}}' "$CONTAINER") || return 1
  test "$current" = "${actual#sha256:}" || return 1
  printf '%s\n' "$current"
}
check(){
  digest "$1"; digest "$2"
  test "$1" != "$2" && test "$(status)" = "$2" || exit 2
  for version in "$1" "$2"; do
    test "$(image_id "$version")" = "$version"
    test "$(podman image inspect -f '{{.Os}}/{{.Architecture}}' "$version")" = "$PLATFORM"
  done
}
switch_image(){
  podman tag "$1" "$alias_ref"
  unit restart
}
case "$1" in
 status) status ;;
 check) check "$2" "$3" ;;
 apply)
   check "$2" "$3"
   printf '%s %s\n' "$2" "$3" > "$BASE/switch.tmp"
   mv "$BASE/switch.tmp" "$BASE/switch"
   switch_image "$2" ;;
 restore)
   digest "$2"; digest "$3"
   test "$(cat "$BASE/switch")" = "$2 $3"
   test "$(image_id "$3")" = "$3"
   current=$(image_id "$alias_ref")
   [[ "$current" = "$2" || "$current" = "$3" ]] || exit 2
   switch_image "$3"
   for wait in 1 2 3 4 5; do
     if [[ "$(status)" = "$3" ]]; then break; fi
     sleep 1
   done
   test "$(status)" = "$3"
   mv "$BASE/switch" "$BASE/last-rollback" ;;
 start|stop|restart) unit "$1" ;;
 logs) if [[ "${DOMAIN:-system}" = user ]]; then journalctl --user --no-pager -u "$NAME" -n 100; else journalctl --no-pager -u "$NAME" -n 100; fi ;;
 *) exit 2 ;;
esac
