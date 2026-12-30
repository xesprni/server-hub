import os, json, subprocess, time, hashlib
from lab import prefix, work, req, task, adopt, root, hub


def local_agent():
    path = work / "state"
    path.mkdir(mode=0o700)
    name = prefix + "mac"
    driver = work / "driver"
    driver.write_text(
        '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\ncase "$1" in\nstatus) cat version;;\napply) echo "$2" >version;;\nrestore) echo "$3" >version;;\ncheck) test -f version;;\n*) exit 1;;\nesac\n'
    )
    driver.chmod(0o700)
    (work / "version").write_text("old")
    files = work / "files"
    files.mkdir()
    digest = hashlib.sha256(driver.read_bytes()).hexdigest()
    service = {
        "name": "web",
        "kind": "package",
        "runtime": "local",
        "driver": str(driver),
        "recoverable": True,
        "files": str(files),
        "allowed": ["test"],
        "bindingFiles": [str(work / "owned.conf")],
        "artifacts": {digest: {"config": "base", "file": str(driver)}},
    }
    policy = {
        "hub": hub,
        "state": str(path),
        "caps": ["monitor", "discover", "read", "write", "deploy"],
        "poll": 1,
        "services": {"web": service},
    }
    binding = work / "owned.conf"
    binding.write_text("one")
    policy_file = work / "agent.json"
    policy_file.write_text(json.dumps(policy))
    k = req("/enrollments", {"host": name, "group": prefix})["enrollment"]
    p = subprocess.Popen(
        [root / "target/debug/agent", policy_file],
        env={"PATH": os.environ["PATH"], "ENROLLMENT": k},
    )
    try:
        for _ in range(30):
            if req("/hosts/" + name)["registered"]:
                break
            time.sleep(0.2)
        assert task(name, "summary")["result"]["ok"]
        assert task(name, "discover")["result"]["ok"]
        req(
            "/hosts/" + name + "/tasks",
            {"op": "write", "service": "web", "args": {"path": "test"}},
            status=403,
        )
        adopt(name, "web")
        args = {"path": "test", "version": "", "body": "aGk="}
        assert task(name, "write", args, "web")["result"]["ok"]
        assert not task(name, "write", args, "web")["result"]["ok"]
        assert (
            task(name, "read", {"path": "test"}, "web")["result"]["data"]["body"]
            == "aGk="
        )
        req(
            "/release-policies",
            {
                "service": "web",
                "environment": prefix,
                "mode": "auto",
                "strategy": "pause",
                "hosts": [name],
            },
            method="PUT",
        )
        h = req("/hosts/" + name)
        rel = req(
            "/artifacts",
            {
                "service": "web",
                "environment": prefix,
                "version": "2",
                "kind": "package",
                "config": "base",
                "digest": digest,
                "event": prefix,
                "compatible": True,
                "arch": h["arch"],
                "os": h["os"],
            },
        )
        for _ in range(40):
            if req("/releases/" + str(rel["id"]))["state"] == "success":
                break
            time.sleep(0.25)
        assert (work / "version").read_text().strip() == digest
        assert req("/releases/" + str(rel["id"]))["state"] == "success"
        assert "aGk=" not in json.dumps(req("/audit-events"))
        binding.write_text("two")
        assert task(name, "discover")["result"]["ok"]
        assert not req("/hosts/" + name + "/instances")[0]["adopted"]
        print("PASS local binding file drift unmanages instance")
        print(
            "PASS native Agent registration, summary, discovery, adoption, edit conflict, digest deployment"
        )
    finally:
        p.terminate()
        p.wait()
