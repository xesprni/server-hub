"""No access to a service manager or container daemon. Verify the driver command contract."""

import shutil, subprocess
from lab import work, root

print(work)
driver = work / "driver"
shutil.copy2(root / "deploy/quadlet-driver.sh", driver)
cfg = work / "lab.container"
cfg.write_text(
    "[Container]\nImage=localhost/server-hub/lab:managed\nContainerName=lab\nPull=never\n"
)
(work / "service.conf").write_text(
    f'BASE="{work}"\nNAME=lab.service\nRUNTIME=quadlet\nCONTAINER=lab\nPLATFORM=linux/arm64\nQUADLET_FILE="{cfg}"\n'
)
a, b = "a" * 64, "b" * 64
(work / "alias").write_text(a)
(work / "running").write_text(a)
for name, body in [
    (
        "systemctl",
        'test "$2" = lab.service || exit 1\ncase "$1" in restart) cp alias running ;; is-active) exit 0 ;; *) exit 2;;esac',
    ),
    (
        "podman",
        """case "$1" in
 image) case "$4" in *Architecture*) echo linux/arm64 ;; *) case "$5" in localhost/*) cat alias ;; *) echo "$5" ;;esac ;; esac ;;
 inspect) cat running ;;
 tag) test "$3" = localhost/server-hub/lab:managed && echo "$2" >alias ;;
 *) exit 1 ;;
 esac""",
    ),
]:
    cmd = work / name
    cmd.write_text("#!/bin/sh\nset -eu\n" + body + "\n")
    cmd.chmod(0o700)


def run(*args, fail=False):
    p = subprocess.run(
        [driver, *args],
        env={"PATH": str(work) + ":/usr/bin:/bin"},
        capture_output=True,
        text=True,
        timeout=3,
    )
    assert (p.returncode != 0) == fail
    return p.stdout.strip()


assert run("status") == a
run("apply", b, a, "approved")
assert run("status") == b
run("restore", b, a)
assert run("status") == a
config = work / "service.conf"
original = config.read_text()
config.write_text(original.replace("lab.service", "LAB.service"))
run("status", fail=True)
config.write_text(original + "DOMAIN=user\n")
(work / "systemctl").write_text("""#!/bin/sh
test "$1" = --user || exit 2
shift
case "$1" in
  is-active) test ! -e stopped && test ! -e warming ;;
  show) test ! -e warming && printf 'LoadState=loaded\\nActiveState=inactive\\nJob=\\n' ;;
  restart) cp alias running; touch warming; (sleep .25; unlink warming) >/dev/null 2>&1 & ;;
  stop) touch stopped ;;
  start) unlink stopped ;;
  *) exit 2 ;;
esac
""")
run("stop")
assert run("status") == "stopped"
run("start")
assert run("status") == a
run("apply", b, a, "approved")
run("restore", b, a)
assert run("status") == a
print(
    "PASS --user only, explicit inactive state, rejected uppercase, delayed rollback readiness"
)
run("apply", b, "absent", "approved", fail=True)
cfg.write_text(cfg.read_text().replace("Pull=never", "Pull=always"))
run("check", b, a, fail=True)
print(
    "PASS dedicated Quadlet alias fixture, exact rollback, uninstalled and auto-pull refused"
)
