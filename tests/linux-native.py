"""Run the release and upload suites in a CPU-limited Linux container with no uplink."""

import os
import subprocess
import threading

from e2e import prefix, root, work
from xboard import relay

print(work)
docker = ["docker", "--context", os.environ.get("LAB_CONTEXT", "desktop-linux")]
binary = root / "target/aarch64-unknown-linux-gnu/debug/agent"
name = "hub-native-" + prefix
image = os.environ["LAB_COMPILER"]
command = docker + [
    "run",
    "-i",
    "--name",
    name,
    "--network",
    "none",
    "--read-only",
    "--tmpfs",
    "/tmp:exec",
    "--cap-drop=ALL",
    "--memory=512m",
    "--cpus=2",
    "--pids-limit=120",
    "--security-opt=no-new-privileges",
    "-v",
    f"{root / 'tests'}:/case/tests:ro",
    "-v",
    f"{root / 'deploy/driver.sh'}:/case/deploy/driver.sh:ro",
    "-v",
    f"{work}:/case/.local/lab:rw",
    "-v",
    f"{binary}:/case/target/debug/agent:ro",
    "-w",
    "/case",
    image,
    "timeout",
    "160",
    "python3",
    "-u",
    "tests/xboard.py",
    "--guest",
]
p = subprocess.Popen(
    command,
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    stderr=(work / "linux.log").open("wb"),
)
threading.Thread(target=relay, args=(p.stdout, p.stdin), daemon=True).start()
try:
    import time

    time.sleep(1)
    for test in ["native", "files"]:
        subprocess.run(
            docker
            + [
                "exec",
                "-e",
                "BOOTSTRAP_KEY",
                name,
                "python3",
                "-u",
                "tests/" + test + ".py",
            ],
            check=True,
            timeout=65,
        )
finally:
    subprocess.run(docker + ["stop", "-t", "1", name], check=True, capture_output=True)
    p.wait(timeout=10)
