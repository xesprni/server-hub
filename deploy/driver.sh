#!/bin/bash
# A separate directory (and trusted service.conf) is required per service.
# No remotely supplied shell fragments, image tags, commands or paths.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
EXTRA=()
COMMAND=()
. ./service.conf
[[ "$BASE" = /* && -d "$BASE" && ! -L "$BASE" ]] || exit 2
[[ "$NAME" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || exit 2
valid() { [[ "$1" =~ ^[0-9a-f]{64}$ ]] || exit 2; }
verify() {
  local sum
  [[ -f "$1" && ! -L "$1" ]] || exit 2
  if command -v sha256sum >/dev/null; then sum=$(sha256sum "$1"); else sum=$(shasum -a 256 "$1"); fi
  [[ "${sum%% *}" = "$2" ]] || exit 2
}
image_ref() {
  if [[ -n "${IMAGE:-}" ]]; then echo "$IMAGE@sha256:$1"; else echo "sha256:$1"; fi
}
compose() { HUB_IMAGE="$(image_ref "$1")" docker compose -p "$PROJECT" -f "$BASE/compose.yaml" "${@:2}"; }
manager() {
  case "$RUNTIME" in
    systemd)
      if [[ "$1" = status ]]; then systemctl is-active --quiet "$NAME"; else systemctl "$1" "$NAME"; fi ;;
    launchd)
      case "$1" in
        status) launchctl print "$DOMAIN/$NAME" | grep -q 'state = running' ;;
        stop) launchctl kill SIGTERM "$DOMAIN/$NAME" ;;
        start|restart) launchctl kickstart -k "$DOMAIN/$NAME" ;;
        *) exit 2 ;;
      esac ;;
    *) exit 2 ;;
  esac
}
engine() { case "$RUNTIME" in compose) docker "$@";; *) "$RUNTIME" "$@";; esac; }
container_id() { engine container inspect -f '{{.Id}}' "$1"; }
# No unmanaged name may be replaced or adopted implicitly.
status() {
  local current id image runtime_state detail
  if [[ ! -e "$BASE/current" ]]; then
    case "$RUNTIME" in
      docker|podman) engine info >/dev/null || return 1; ! container_id "$NAME" >/dev/null 2>&1 || return 1 ;;
      compose) id=$(compose "absent" ps -aq "$NAME") || return 1; [[ -z "$id" ]] || return 1 ;;
      systemd|launchd) [[ ! -e "$BASE/program" && ! -e "$BASE/runtime.conf" ]] || return 1
        if manager status >/dev/null 2>&1; then return 1; fi ;;
      *) return 1 ;;
    esac
    echo absent; return
  fi
  current=$(cat "$BASE/current"); valid "$current" || return 1
  case "$RUNTIME" in
    docker|podman|compose)
      id=$(cat "$BASE/active-id") || return 1
      valid "$id" || return 1
      if [[ "$RUNTIME" = compose ]]; then
        [[ "$(compose "$current" ps -aq "$NAME")" = "$id" ]] || return 1
      else
        [[ "$(container_id "$NAME")" = "$id" ]] || return 1
      fi
      runtime_state=$(engine inspect -f '{{.State.Status}}' "$id") || return 1
      image=$(engine image inspect -f '{{.Id}}' "$(image_ref "$current")") || return 1
      [[ "$(engine inspect -f '{{.Image}}' "$id")" = "$image" ]] || return 1
      case "$runtime_state" in running) ;; exited) echo stopped; return ;; *) return 1 ;; esac ;;
    *) verify "$BASE/program" "$current" || return 1
       if ! manager status >/dev/null; then
         if [[ "$RUNTIME" = systemd ]]; then
           detail=$(systemctl show -p LoadState,ActiveState,Job "$NAME") || return 1
           grep -qx 'LoadState=loaded' <<<"$detail" || return 1
           grep -qx 'ActiveState=inactive' <<<"$detail" || return 1
           if grep -E '^Job=.' <<<"$detail" | grep -qv '^Job=0$'; then return 1; fi
         elif [[ "$RUNTIME" = launchd ]]; then
           detail=$(launchctl print "$DOMAIN/$NAME") || return 1
           grep -Eq '^[[:space:]]*state = not running$' <<<"$detail" || return 1
         else return 1
         fi
         echo stopped
         return
       fi ;;
  esac
  echo "$current"
}
prepare() {
  local platform
  valid "$1"
  case "$RUNTIME" in
    docker|podman|compose)
      platform=$(engine image inspect -f '{{.Os}}/{{.Architecture}}' "$(image_ref "$1")")
      [[ "$platform" = "$PLATFORM" ]] || exit 2
      if [[ "$RUNTIME" = compose ]]; then
        # Resolve only the selected service. Refuse builds and shared namespace dependencies.
        compose "$1" config --format json "$NAME" | python3 -c '
import json,sys
v=json.load(sys.stdin)["services"][sys.argv[1]]
if (v.get("image")!=sys.argv[2] or any(k in v for k in ("build","extends","volumes_from","container_name")) or
 any(str(v.get(k,"")).startswith(("service:","container:")) for k in ("network_mode","pid","ipc"))):
    raise SystemExit(2)' "$NAME" "$(image_ref "$1")"
      fi ;;
    systemd|launchd) verify "$BASE/artifacts/$1" "$1" ;;
    *) exit 2 ;;
  esac
}
precheck() {
  valid "$1"
  [[ "$2" = absent ]] || valid "$2"
  [[ "$3" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || exit 2
  [[ "$(status)" = "$2" && "$1" != "$2" ]] || exit 2
  prepare "$1"
  if [[ "$2" != absent ]]; then prepare "$2"; fi
  if [[ "${CONFIGURED:-no}" = yes ]]; then
    [[ -f "$BASE/configs/$3" && ! -L "$BASE/configs/$3" ]] || exit 2
    [[ "$2" = absent || -f "$BASE/runtime.conf" ]] || exit 2
  fi
}
write_marker() { printf '%s\n' "$2" > "$BASE/$1.tmp"; mv "$BASE/$1.tmp" "$BASE/$1"; }
apply_version() {
  local new=$1 old=$2 cfg=$3 id previous
  precheck "$new" "$old" "$cfg"
  if [[ "${CONFIGURED:-no}" = yes && "$old" != absent ]]; then cp "$BASE/runtime.conf" "$BASE/prior.conf"; fi
  if [[ "$old" != absent && -f "$BASE/active-id" ]]; then
    # Only retire a previously recorded, stopped predecessor on the next change.
    # Never infer ownership from a prefix or remove the current rollback target.
    if [[ "$RUNTIME" != compose && "${RETAIN_PREVIOUS:-one}" = one && -f "$BASE/previous-id" ]]; then
      previous=$(cat "$BASE/previous-id"); valid "$previous"
      if [[ "$previous" != "$(cat "$BASE/active-id")" && "$(container_id "$NAME.previous.$previous" 2>/dev/null || true)" = "$previous" ]]; then
        [[ "$(engine inspect -f '{{.State.Running}}' "$previous")" = false ]] || exit 2
        engine rm "$previous" >/dev/null
      fi
    fi
    cp "$BASE/active-id" "$BASE/previous-id"
  fi
  write_marker journal "$new $old"
  write_marker staged-id pending
  if [[ "${CONFIGURED:-no}" = yes ]]; then install -m 600 "$BASE/configs/$cfg" "$BASE/runtime.conf.new"; mv "$BASE/runtime.conf.new" "$BASE/runtime.conf"; fi
  case "$RUNTIME" in
    docker|podman)
      # Stage first. The prior container retains its exact local flags, mounts and image.
      id=$(engine create --pull=never --name "$NAME.stage.$new" --read-only --cap-drop ALL --security-opt no-new-privileges ${EXTRA[@]+"${EXTRA[@]}"} "$(image_ref "$new")" ${COMMAND[@]+"${COMMAND[@]}"})
      write_marker staged-id "$id"
      if [[ "$old" != absent ]]; then
        previous=$(cat "$BASE/previous-id")
        engine stop "$previous" >/dev/null
        engine rename "$previous" "$NAME.previous.$previous"
      fi
      engine rename "$id" "$NAME"
      engine start "$id" >/dev/null
      write_marker active-id "$id" ;;
    compose)
      compose "$new" up --no-deps --no-build --pull never -d "$NAME"
      id=$(compose "$new" ps -aq "$NAME")
      valid "$id"; write_marker staged-id "$id"; write_marker active-id "$id" ;;
    *)
      install -m 755 "$BASE/artifacts/$new" "$BASE/program.new"
      mv "$BASE/program.new" "$BASE/program"
      manager restart ;;
  esac
  write_marker current "$new"
}
restore_version() {
  local new=$1 old=$2 id previous
  valid "$new"
  if [[ "$old" != absent ]]; then prepare "$old"; fi
  [[ "$(cat "$BASE/journal")" = "$new $old" ]] || exit 2
  if [[ "${CONFIGURED:-no}" = yes ]]; then
    if [[ "$old" = absent ]]; then rm -f "$BASE/runtime.conf"; else cp "$BASE/prior.conf" "$BASE/runtime.conf"; fi
  fi
  case "$RUNTIME" in
    docker|podman)
      id=$(cat "$BASE/staged-id")
      if [[ "$id" = pending ]]; then
        # No confirmed new ID. Never guess a container by name or delete it.
        [[ "$(status)" = "$old" ]] || exit 2
        mv "$BASE/journal" "$BASE/last-rollback"
        return
      fi
      valid "$id"
      [[ "$(engine inspect -f '{{.Image}}' "$id")" = "$(engine image inspect -f '{{.Id}}' "$(image_ref "$new")")" ]] || exit 2
      engine rm -f "$id" >/dev/null
      if [[ "$old" != absent ]]; then
        previous=$(cat "$BASE/previous-id"); valid "$previous"
        if [[ "$(container_id "$NAME" 2>/dev/null || true)" != "$previous" ]]; then engine rename "$previous" "$NAME"; fi
        engine start "$previous" >/dev/null; write_marker active-id "$previous"
      fi ;;
    compose)
      if [[ "$old" = absent ]]; then
        id=$(compose "$new" ps -aq "$NAME")
        if [[ -n "$id" ]]; then
          valid "$id"
          [[ "$(engine inspect -f '{{.Image}}' "$id")" = "$(engine image inspect -f '{{.Id}}' "$(image_ref "$new")")" ]] || exit 2
          engine rm -f "$id" >/dev/null
        fi
      else
        compose "$old" up --no-deps --no-build --pull never -d "$NAME"
        write_marker active-id "$(compose "$old" ps -aq "$NAME")"
      fi ;;
    *)
      if [[ "$old" = absent ]]; then
        if manager status >/dev/null 2>&1; then manager stop; fi
        if [[ -e "$BASE/program" ]]; then verify "$BASE/program" "$new"; rm "$BASE/program"; fi
      else
        install -m 755 "$BASE/artifacts/$old" "$BASE/program.new"
        mv "$BASE/program.new" "$BASE/program"
        manager restart
      fi ;;
  esac
  if [[ "$old" = absent ]]; then rm -f "$BASE/current" "$BASE/active-id"; else write_marker current "$old"; fi
  mv "$BASE/journal" "$BASE/last-rollback"
}
case "$1" in
 describe)
   [[ "$RUNTIME" = compose ]] || exit 2
   compose "absent" config --no-interpolate --format json "$NAME" | python3 -c '
import json,sys
s=json.load(sys.stdin)["services"][sys.argv[1]]
print("build" if "build" in s else ("image" if s.get("image") else "unknown"))' "$NAME" ;;
 status) status ;;
 check) precheck "$2" "$3" "$4" ;;
 apply) apply_version "$2" "$3" "$4" ;;
 restore) restore_version "$2" "$3" ;;
 logs)
   case "$RUNTIME" in
     compose) compose "$(cat "$BASE/current")" logs --no-color --tail 100 "$NAME" ;;
     *) tail -n 100 "$BASE/service.log" ;;
   esac ;;
 start|stop|restart)
   case "$RUNTIME" in
     compose) compose "$(cat "$BASE/current")" "$1" "$NAME" ;;
     docker|podman) engine "$1" "$(cat "$BASE/active-id")" ;;
     *) manager "$1" ;;
   esac ;;
 *) exit 2 ;;
esac
