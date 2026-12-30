"""Real Hub, Agent, Docker and Compose. Only our unique local services are discoverable."""

from lab import root, hub, work, req, adopt, prefix, task
import os, subprocess, time, json, shutil

env = {
    "PATH": os.environ["PATH"],
    "DOCKER_CONTEXT": os.environ.get("LAB_CONTEXT", "desktop-linux"),
}


def docker(*args, body=None):
    return subprocess.check_output(
        ["docker", *args],
        input=body,
        text=True,
        env=env,
        stderr=subprocess.DEVNULL,
        timeout=45,
    ).strip()


assert docker(
    "context",
    "inspect",
    os.environ.get("LAB_CONTEXT", "desktop-linux"),
    "--format",
    "{{.Endpoints.docker.Host}}",
).startswith("unix://")


def image(tag):
    docker(
        "build",
        "--network=none",
        "--pull=false",
        "-t",
        prefix + "-" + tag,
        "-",
        body="FROM python:3.12.11-slim-bookworm\nLABEL case="
        + prefix
        + tag
        + '\nCMD ["python","-u","-c","import time; print(123); time.sleep(240)"]\n',
    )
    return docker("image", "inspect", "-f", "{{.Id}}", prefix + "-" + tag).split(":")[1]


platform = docker(
    "image",
    "inspect",
    "-f",
    "{{.Os}}/{{.Architecture}}",
    "python:3.12.11-slim-bookworm",
)
assert platform in ("linux/arm64", "linux/amd64")
a, b = image("old"), image("new")
print("lab", work)
for rt in ["docker", "compose"]:
    d = work / rt
    d.mkdir()
    host = prefix + rt
    name = host + "web"
    shutil.copy2(root / "deploy/driver.sh", d)
    script = d / "docker"
    executable = shutil.which("docker")
    script.write_text(f"""#!/bin/sh
case "$1 $2" in
 "ps -a") shift;exec "{executable}" ps --filter name={name} "$@" ;;
 "compose ls") shift 2;exec "{executable}" compose ls --filter name={host} "$@" ;;
 *) exec "{executable}" "$@" ;;
esac
""")
    script.chmod(0o700)
    (d / "service.conf").write_text(
        f'BASE="{d}"\nNAME={name}\nPROJECT={host}\nPLATFORM={platform}\nRUNTIME={rt}\nEXTRA=(--network none)\nIMAGE=""\n'
    )
    (d / "compose.yaml").write_text(
        "services:\n  "
        + name
        + ":\n    image: ${HUB_IMAGE}\n    read_only: true\n    network_mode: none\n    cap_drop: [ALL]\n"
    )
    service = {
        "runtime": rt,
        "name": name,
        "kind": rt,
        "driver": str(d / "driver.sh"),
        "recoverable": True,
        "artifacts": {k: {"config": "safe"} for k in [a, b]},
    }
    policy = {
        "hub": hub,
        "state": str(d / "state"),
        "pollMs": 150,
        "caps": ["discover", "logs", "deploy"],
        "engines": [rt],
        "services": {"web": service},
    }
    (d / "policy").write_text(json.dumps(policy))
    key = req("/enrollments", {"host": host, "group": prefix})["enrollment"]
    agent = subprocess.Popen(
        [root / "target/debug/agent", d / "policy"],
        env={**env, "PATH": str(d) + ":" + env["PATH"], "ENROLLMENT": key},
        stderr=(d / "agent.log").open("wb"),
    )
    try:
        for _ in range(50):
            h = req("/hosts/" + host)
            if h["registered"]:
                break
            time.sleep(0.12)
        response = task(host, "discover")
        assert (
            response["result"]["ok"]
            and response["result"]["data"]["engines"][rt] == "ready"
        ), response["result"].get("error")
        adopt(host, "web")
        scope = {"service": "web", "environment": host}
        req(
            "/release-policies",
            {
                **scope,
                "mode": "auto",
                "hosts": [host],
                "strategy": "pause",
                "grace": 1,
                "timeout": 5,
            },
            method="PUT",
        )
        for digest in [a, b]:
            row = req(
                "/artifacts",
                {
                    **scope,
                    "event": rt + digest,
                    "version": digest,
                    "digest": digest,
                    "config": "safe",
                    "kind": rt,
                    "arch": h["arch"],
                    "os": h["os"],
                    "compatible": True,
                },
            )
            for _ in range(100):
                state = req("/releases/" + str(row["id"]))["state"]
                if state != "running":
                    break
                time.sleep(0.2)
            assert state == "success", (state, rt)
            assert (
                docker(
                    "inspect", "-f", "{{.Image}}", (d / "active-id").read_text().strip()
                )
                == "sha256:" + digest
            )
            logs = task(host, "logs", service="web")
            assert logs["result"]["ok"] and "123" in logs["result"]["data"]
        assert task(host, "discover")["result"]["ok"]
        assert any(
            i["id"] == "web" and i["adopted"] and i["info"]["version"] == b
            for i in req("/hosts/" + host + "/instances")
        )
        print(
            "PASS",
            rt,
            "Hub -> Agent -> real engine, install, change, logs, rediscovery",
        )
    finally:
        agent.terminate()
        agent.wait(timeout=8)
        active = d / "active-id"
        if active.exists():
            identifier = active.read_text().strip()
            assert docker("inspect", "-f", "{{.Image}}", identifier) in [
                "sha256:" + a,
                "sha256:" + b,
            ]
            docker("stop", "-t", "1", identifier)
