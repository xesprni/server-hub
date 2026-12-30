"""Run on a new lab host. The only writable root contains synthetic data."""

import base64
import concurrent.futures
import hashlib
import json
import os
import subprocess
import time

from e2e import adopt, hub, prefix, req, role, root, task, work

name = prefix + "files"
state = work / "state"
state.mkdir(mode=0o700)
files = work / "files"
files.mkdir()
(files / "dir").mkdir()
(files / "escape").symlink_to(state)
(files / "hard").write_bytes(b"test")
os.link(files / "hard", files / "duplicate")
policy = work / "file-policy.json"
policy.write_text(
    json.dumps(
        {
            "hub": hub,
            "state": str(state),
            "pollMs": 100,
            "caps": ["read", "write", "discover", "monitor"],
            "services": {
                "web": {
                    "name": "web",
                    "runtime": "local",
                    "kind": "package",
                    "files": str(files),
                    "allowed": [
                        "dir/file",
                        "hard",
                        "escape/identity.json",
                        "checksum",
                        "a",
                        "b",
                    ],
                }
            },
        }
    )
)
k = req("/enrollments", {"host": name, "group": prefix})["enrollment"]


def start():
    return subprocess.Popen(
        [root / "target/debug/agent", policy],
        env={"PATH": os.environ["PATH"], "ENROLLMENT": k},
    )


def stop(proc):
    proc.terminate()
    proc.wait(timeout=5)


def wait(r, success=True):
    for _ in range(120):
        t = req(r["url"])
        if t["state"] not in ("sent", "queued"):
            assert (t["state"] == "success") == success, t["state"]
            return t["result"]["data"] if success else t["result"]
        time.sleep(0.08)
    raise RuntimeError("Agent receipt timed out")


def sha(b):
    return hashlib.sha256(b).hexdigest()


def chunk(b):
    return {"sha256": sha(b), "body": base64.b64encode(b).decode()}


def send(path, index, b, status=200):
    return req(f"{path}/parts/{index}", chunk(b), method="PUT", status=status)


proc = start()
try:
    for _ in range(60):
        if req("/hosts/" + name)["registered"]:
            break
        time.sleep(0.1)
    assert task(name, "discover")["result"]["ok"]
    data = os.urandom(700011)
    options = {
        "host": name,
        "service": "web",
        "path": "dir/file",
        "mode": "write",
        "size": len(data),
        "sha256": sha(data),
        "version": "",
    }
    req("/transfers", options, status=403)
    adopt(name, "web")
    reader = role("reader", ["read"])
    req("/transfers", options, key=reader, status=403)
    req("/transfers", {**options, "size": 33554433}, status=400)
    req(
        "/hosts/" + name + "/tasks", {"op": "file_finish", "service": "web"}, status=403
    )
    for bad in ("/etc", "../policy", "dir//bad", "x/./y", "dir/.hub-abc"):
        req("/transfers", {**options, "path": bad}, status=400)
    for bad in ("escape/identity.json", "hard"):
        info = req("/transfers", {**options, "mode": "read", "path": bad})
        wait(info, False)
    create = req("/transfers", options)
    url = "/transfers/" + create["transfer"]
    req(url, key=reader, status=404)
    parts = [
        data[i : i + create["chunk"]] for i in range(0, len(data), create["chunk"])
    ]
    req(url + "/complete", {}, status=409)
    send(url, 999, b"x", 400)
    req(
        url + "/parts/0",
        {**chunk(parts[0]), "sha256": "0" * 64},
        method="PUT",
        status=400,
    )
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        repeats = list(pool.map(lambda _: send(url, 0, parts[0]), range(4)))
    assert len({t["id"] for t in repeats}) == 1
    wait(repeats[0])
    send(url, 0, b"X" * len(parts[0]), 409)
    stop(proc)
    proc = start()
    assert req(url)["steps"][0]["state"] == "success"
    start_time = time.perf_counter()
    for i in reversed(range(1, len(parts))):
        wait(send(url, i, parts[i]))
    assert not (files / "dir/file").exists()
    done = req(url + "/complete", {})
    wait(done)
    assert req(url + "/complete", {}) == done
    assert (files / "dir/file").read_bytes() == data
    listing = req(
        "/hosts/" + name + "/files",
        {"op": "list", "service": "web", "args": {"path": "dir"}},
    )
    assert wait(listing) == ["dir/file"]
    print(
        "PASS interrupted multipart",
        len(data),
        len(parts),
        "parts, duplicate, checksum, auth, path, hardlink, symlink, resume",
        round(time.perf_counter() - start_time, 3),
    )
    info = req("/transfers", {**options, "mode": "read"})
    meta = wait(info)
    assert meta["version"] == sha(data)
    url = "/transfers/" + info["transfer"]
    actual = bytearray()
    for i in range(len(parts)):
        part = wait(req(f"{url}/parts/{i}", {}))
        value = base64.b64decode(part["body"])
        assert sha(value) == part["sha256"]
        actual.extend(value)
    assert data == actual
    assert req(url)["meta"]["state"] == "complete"
    req(url + "/cancel", {})
    for _ in range(5):
        info = req("/transfers", {**options, "mode": "read", "path": "dir/file"})
        wait(info)
        link = "/transfers/" + info["transfer"]
        for n in range(len(parts)):
            wait(req(link + "/parts/" + str(n), {}))
        assert req(link)["meta"]["state"] == "complete"
    for _ in range(20):
        t = req(
            "/transfers",
            {**options, "path": "checksum", "size": 3, "sha256": sha(b"xyz")},
        )
        link = "/transfers/" + t["transfer"]
        wait(send(link, 0, b"xyz"))
        req(link + "/cancel", {})
    time.sleep(0.5)
    assert not list((state / "parts").glob("*"))
    print(
        "PASS 5 repeated reads, 20 sequential stage/cancel cycles, zero occupied spool slots"
    )
    for corrupt in [True, False]:
        args = {
            **options,
            "path": "checksum",
            "size": 3,
            "sha256": sha(b"xyz" if corrupt else b"abc"),
        }
        transfer = req("/transfers", args)
        url = "/transfers/" + transfer["transfer"]
        wait(send(url, 0, b"abc"))
        if not corrupt:
            (files / "checksum").write_text("from another editor")
        wait(req(url + "/complete", {}), False)
    assert (files / "checksum").read_text() == "from another editor"
    live = ["/transfers/" + req("/transfers", options)["transfer"] for _ in range(4)]
    req("/transfers", options, status=429)
    for link in live[1:]:
        req(link + "/cancel", {})
    req(live[1] + "/parts/0", chunk(parts[0]), method="PUT", status=409)
    req("/hosts/" + name + "/policy", {"policy": ["read"]}, method="PUT")
    req(live[0], status=403)
    req(live[0] + "/cancel", {})
    print(
        "PASS read, CAS collision, total digest failure, cancellation, concurrent limits and policy revocation"
    )
finally:
    stop(proc)
