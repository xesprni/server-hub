"""Optional signed, cold-start Mihomo integration in an offline container.

ROUTING_KERNELS must contain the official compressed Linux releases named
below. The probe cannot accept a user subscription or a remote destination.
"""

import gzip
import json
import os
import re
import secrets
import shutil
import subprocess
import tarfile
import tempfile
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit

import yaml
from isolated import local_engine, local_pg
from routing_documents import get
from routing_outlets import first_selections

DIGESTS = {
    "arm64": (
        "arm64",
        "8ded8c0519e8c10cecdc0e41f1317e798c47947f7337c91a562600ab3ce60925",
        "7dcf7445d816d8a0069255625a70836bb1ff5750c7422d8a13ce74c0a3a19ff6",
    ),
    "amd64": (
        "amd64-v1",
        "5777e4707c64d3b49767509e052783345353d676df04652c50ac4795526f2f0d",
        "46c37c49897680f296d2af2b142ddc02fce6f9db139ffbf51b61389f6c22be2a",
    ),
}


def docker(*args):
    return subprocess.check_output(
        local_engine() + list(map(str, args)), text=True
    ).strip()


def install(folder):
    root = Path(os.environ["ROUTING_KERNELS"])
    arch = docker("version", "--format", "{{.Server.Arch}}")
    cpu, mi_digest, sb_digest = DIGESTS[arch]
    mi = root / f"mihomo-linux-{cpu}-v1.19.36.gz"
    sb = root / f"sing-box-1.14.12-linux-{arch}.tar.gz"
    assert sha256(mi.read_bytes()).hexdigest() == mi_digest
    assert sha256(sb.read_bytes()).hexdigest() == sb_digest
    (folder / "mihomo").write_bytes(gzip.decompress(mi.read_bytes()))
    with tarfile.open(sb) as package:
        (folder / "sing-box").write_bytes(
            package.extractfile(sb.name.removesuffix(".tar.gz") + "/sing-box").read()
        )
    for name in ["mihomo", "sing-box"]:
        (folder / name).chmod(0o755)
    shutil.copyfile("tests/mihomo_probe.py", folder / "probe.py")


def replay(folder, data, preview, replies):
    # The private parent is mode 0700. Only the per-run copy in the
    # isolated container must be readable by its unprivileged process.
    for name, text in {
        "yaml": data,
        "config": json.dumps(yaml.safe_load(data)),
        "preview": json.dumps(preview),
        "children": json.dumps(replies),
    }.items():
        (folder / name).write_text(text)
        (folder / name).chmod(0o644)
    (folder / "probe.py").chmod(0o644)
    cid = docker(
        "create",
        "--pull=never",
        "--network",
        "none",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "--user",
        "65534:65534",
        "python:3.12.11-slim-bookworm",
        "python",
        "-u",
        "/media/probe.py",
    )
    assert re.fullmatch("[0-9a-f]{64}", cid)
    try:
        docker("cp", str(folder) + "/.", cid + ":/media/")
        assert (
            docker(
                "inspect",
                "--format",
                "{{.HostConfig.NetworkMode}} {{len .Mounts}}",
                cid,
            )
            == "none 0"
        )
        subprocess.run(local_engine() + ["start", "-a", cid], check=True, timeout=100)
        assert docker("inspect", "--format", "{{.State.ExitCode}}", cid) == "0"
    finally:
        docker("rm", "-f", cid)


def verify(lab, plan, fetch):
    local_pg()
    assert __debug__ and os.environ["LAB_DB"].startswith("hub-lab-layer-p1-")
    req = lab.req
    ports = secrets.SystemRandom().sample(
        [x for x in range(31000, 45500) if x != urlsplit(lab.hub).port], 7
    )
    ids = [
        req(
            "/nodes",
            {
                "name": name + "-Edge-01",
                "address": "127.0.0.1",
                "port": port,
                "grp": "default",
            },
        )["id"]
        for name, port in zip(["HK", "JP", "TW", "US", "SG", "KR", "DE"], ports)
    ]
    with tempfile.TemporaryDirectory() as private:
        folder = Path(private, "replay")
        folder.mkdir(mode=0o755)
        install(folder)
        for name, nodes in [
            ("seven", ids),
            ("six", ids[:6]),
            ("one", ids[:1]),
            ("other", ids[-1:]),
        ]:
            sub = req("/subscriptions", {"name": "sample-" + name, "nodes": nodes})[
                "id"
            ]
            request = {
                "name": "probe-" + name,
                "kind": "merged",
                "format": "yaml",
                "plan": plan["id"],
                "subscription": sub,
            }
            preview = req("/routing/preview", request)
            assert preview["valid"]
            payload = dict(
                request,
                confirmed=True,
                versions=preview["versions"],
                planRevision=plan["revision"],
                groupProof=preview["groupProof"],
                review=preview["deliveryProof"],
            )
            url = req("/routing/links", payload)["link"]
            data = get(lab, url)
            config = yaml.safe_load(data)
            groups = preview["groupResolution"]
            first_selections(config, groups)
            replies = fetch(lab, [p["url"] for p in config["rule-providers"].values()])
            assert len(replies) == 79
            print("Fresh client", name, flush=True)
            replay(folder, data, groups, replies)
            if name == "one":
                endpoint = f"/nodes/{nodes[0]}"
                req(endpoint, {"enabled": False}, method="PATCH")
                req(url, key=None, status=404, raw=True)
                req(urlsplit(next(iter(replies))).path, key=None, status=404, raw=True)
                assert not req("/routing/preview", request)["valid"]
                req("/routing/links", payload, status=409)
                req(endpoint, {"enabled": True}, method="PATCH")
                print("PASS no usable nodes, issuance and cached links denied")
