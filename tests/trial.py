"""Only synthetic local Agent policies and explicit lab sockets."""

import os, time, subprocess, json
from lab import prefix, hub, work, req, root

for enabled in [False, True]:
    h = prefix + ("dual" if enabled else "control")
    p = work / h
    p.mkdir(mode=0o700)
    conf = {
        "state": str(p / "state"),
        "hub": hub,
        "caps": ["monitor"] if enabled else ["upgrade"],
        "monitor": os.environ["MONITOR_URL"],
        "poll": 60,
    }
    (p / "policy").write_text(json.dumps(conf))
    ticket = req("/enrollments", {"host": h, "group": prefix})["enrollment"]
    start = time.monotonic()
    proc = subprocess.Popen(
        [root / "target/debug/agent", p / "policy"],
        env={
            "PATH": os.environ["PATH"],
            "ENROLLMENT": ticket,
            "HUB_SUPERVISED": "1",
            "HUB_CANDIDATE": "1",
        },
        stderr=(p / "trial.log").open("w"),
    )
    try:
        while time.monotonic() - start < 18 and not (p / "state" / "online").exists():
            time.sleep(0.15)
        assert (p / "state" / "online").exists()
        assert (p / "state" / "monitor-online").exists() == enabled
        assert (p / "state").stat().st_mode & 0o777 == 0o700
        print(
            "PASS 60s poll candidate, monitor",
            enabled,
            "online sec",
            round(time.monotonic() - start, 2),
        )
    finally:
        proc.terminate()
        proc.wait(timeout=6)
