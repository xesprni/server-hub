"""Use only local test images on Docker Desktop. No network or live workloads."""

import os
import pathlib
import secrets
import shutil
import subprocess

from isolated import local_engine

local_engine()
root = pathlib.Path(__file__).resolve().parents[1]
name = "hubiso" + secrets.token_hex(5)
work = root / ".local" / "lab" / name
work.mkdir(parents=True, mode=0o700)
print(work)
env = {**os.environ, "DOCKER_CONTEXT": os.environ.get("LAB_CONTEXT", "default")}


def docker(*args, body=None):
    return subprocess.run(
        ["docker", *args],
        input=body,
        capture_output=True,
        check=True,
        text=True,
        env=env,
    ).stdout.strip()


def image(label):
    tag = name + "-" + label
    docker(
        "build",
        "--network=none",
        "--pull=false",
        "-t",
        tag,
        "-",
        body="FROM python:3.12.11-slim-bookworm\nLABEL lab="
        + tag
        + '\nCMD ["sleep","240"]\n',
    )
    return docker("image", "inspect", "-f", "{{.Id}}", tag).split(":")[1]


def driver(*args, success=True):
    r = subprocess.run(
        [str(work / "driver.sh"), *args],
        capture_output=True,
        text=True,
        env=env,
        timeout=45,
        check=False,
    )
    assert (r.returncode == 0) == success, (args[0], r.returncode, r.stderr[-450:])
    return r.stdout.strip()


shutil.copy2(root / "deploy" / "driver.sh", work)
a = image("old")
b = image("new")
platform = docker("image", "inspect", "-f", "{{.Os}}/{{.Architecture}}", "sha256:" + a)
assert platform in ("linux/arm64", "linux/amd64")
for runtime in ["docker", "compose"]:
    base = work / runtime
    base.mkdir()
    service = name + runtime
    config = work / "service.conf"
    conf = f'BASE="{base}"\nNAME={service}\nPROJECT={name}\nPLATFORM={platform}\nRUNTIME={runtime}\nIMAGE=""\nEXTRA=(--network none)\nCOMMAND=(sleep 240)\n'
    config.write_text(conf)
    yaml = base / "compose.yaml"
    definition = (
        "services:\n  "
        + service
        + ":\n    image: ${HUB_IMAGE}\n    network_mode: none\n    read_only: true\n    cap_drop: [ALL]\n  database:\n    image: sha256:"
        + a
        + "\n    network_mode: none\n"
    )
    yaml.write_text(definition)
    if runtime == "compose":
        yaml.write_text(definition.replace("    image: ${HUB_IMAGE}", "    build: ."))
        driver("check", a, "absent", "first", success=False)
        yaml.write_text(definition)
    assert driver("status") == "absent"
    config.write_text(
        conf.replace(
            platform, "linux/amd64" if platform == "linux/arm64" else "linux/arm64"
        )
    )
    driver("check", a, "absent", "first", success=False)
    config.write_text(conf)
    driver("check", a, "absent", "first")
    driver("apply", a, "absent", "first")
    assert driver("status") == a
    prior = (base / "active-id").read_text().strip()
    driver("stop")
    assert driver("status") == "stopped"
    driver("start")
    assert driver("status") == a
    print("PASS", runtime, "verified stopped and running states")
    if runtime == "docker":
        (base / "runtime.conf").write_text("original")
        (base / "configs").mkdir()
        (base / "configs" / "second").write_text("candidate")
        config.write_text(conf + "CONFIGURED=yes\nEXTRA=(--invalid-local-option)\n")
        driver("apply", b, a, "second", success=False)
        driver("restore", b, a)
        assert (base / "runtime.conf").read_text() == "original" and driver(
            "status"
        ) == a
        config.write_text(conf)
        print("PASS create failure and exact predecessor config")
    else:
        driver("logs")
    try:
        driver("apply", b, a, "second")
        assert driver("status") == b
        driver("restore", b, a)
        assert driver("status") == a
        if runtime == "docker":
            assert (base / "active-id").read_text().strip() == prior
        if runtime == "compose":
            assert not docker(
                "ps",
                "-aq",
                "--filter",
                "label=com.docker.compose.project=" + name,
                "--filter",
                "label=com.docker.compose.service=database",
            )
        print(
            "PASS",
            runtime,
            "architecture gate, install, update, exact rollback, isolation",
        )
    finally:
        docker("stop", "-t", "1", (base / "active-id").read_text().strip())
# A separate failed first installation should leave no managed instance.
base = work / "new"
base.mkdir()
config.write_text(
    f'BASE="{base}"\nNAME={name}fresh\nPLATFORM={platform}\nRUNTIME=docker\nIMAGE=""\nEXTRA=(--network none)\nCOMMAND=()\n'
)
driver("apply", b, "absent", "fresh")
driver("restore", b, "absent")
assert driver("status") == "absent"
print("PASS failed installation removed only the new container")
