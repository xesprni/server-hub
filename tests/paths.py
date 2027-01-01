"""Inspect all registered Hub shapes and send failures without following redirects."""

import os
import re
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request

from e2e import hub, req, urlopen
from routes import inventory

root = Path(__file__).resolve().parents[1]

methods = [
    (method.lower(), path) for label, method, path in inventory(root) if label == "hub"
]
all_routes = {path for _, path in methods}
assert len(all_routes) >= 60


def check_mount(origin, label):
    assert re.fullmatch(r"http://127\.0\.0\.1:\d+", origin)
    expected = {}
    for listener, method, path in inventory(root):
        if label == listener:
            expected.setdefault(path, set()).add(method)
    for path, verbs in expected.items():
        target = re.sub(r"\{[^}]+\}", "1", path)
        # No handler should run. Axum returns the actual method set at this mount.
        probe = Request(origin + target, method="HUB-CHECK")
        if label == "display":
            probe.add_header("Origin", origin)
        try:
            response = urlopen(probe, timeout=5)
        except HTTPError as e:
            response = e
        with response:
            assert response.status == 405, (label, path, response.status)
            allowed = {m.strip() for m in response.headers["Allow"].split(",")}
            assert allowed == verbs | ({"HEAD"} if "GET" in verbs else set()), (
                path,
                allowed,
                verbs,
            )
    print("PASS", label, len(expected), "live Allow headers agree with manifest")


check_mount(hub, "hub")
if os.getenv("TEST_PORTAL"):
    check_mount(os.environ["TEST_PORTAL"], "portal")
if os.getenv("HOOK_URL"):
    check_mount(os.environ["HOOK_URL"], "hook")
if os.getenv("TEST_DISPLAY"):
    check_mount(os.environ["TEST_DISPLAY"], "display")

negative = 0
for method, path in methods:
    assert not re.search(r"/v\d+(/|$)", path)
    real = re.sub(r"\{[^}]+\}", "1", path)
    variants = ["/v1" + real, "/v2" + real, "/api/v1" + real]
    if real.startswith("/api/"):
        variants.extend(real.replace("/api/", f"/api/v{i}/", 1) for i in [1, 2])
    for endpoint in variants:
        req(
            endpoint,
            {} if method != "get" else None,
            key=None,
            method=method.upper(),
            status=404,
        )
        negative += 1
for path in (
    "/api/v1/client/subscribe",
    "/api/v2/client/subscribe",
    "/api/v1/server/UniProxy/user",
    "/api/v1/server/config",
    "/api/v1/server/ws",
):
    req(path, key=None, status=404)
    print("GET", path, "404")
    negative += 1
for directory in [
    "database",
    "hub-api/migrations",
    "hub-api/src",
    "portal-api/src",
    "portal-api/migrations",
    "portal/src",
    "agent/src",
    "console/src",
    "deploy",
    "docs",
    "monitor-worker",
    "shared/src",
]:
    for file in (root / directory).glob("**/*"):
        if {"node_modules", ".wrangler", "target", "dist", "build"}.intersection(
            file.parts
        ):
            continue
        if file.is_file() and (
            file.name == "Dockerfile"
            or file.suffix
            in {
                ".rs",
                ".sql",
                ".tsx",
                ".ts",
                ".js",
                ".py",
                ".go",
                ".toml",
                ".yaml",
                ".yml",
                ".sh",
                ".json",
                ".md",
                ".example",
            }
        ):
            for line in file.read_text().splitlines():
                if re.search(r"/v\d+(?=/|$|[?#\s\x60\x22\x27])", line):
                    assert file.suffix == ".md" and ("404" in line or "负例" in line), (
                        file
                    )
for file in [
    "README.md",
    "console/edge.js",
    "console/vite.config.ts",
    "console/.env.example",
    "console/wrangler.toml",
    ".github/workflows/check.yml",
]:
    assert not re.search(r"/v\d+(?:/|\b)", (root / file).read_text()), file
for path in [
    "/me",
    "/roles",
    "/hosts",
    "/releases",
    "/subscriptions",
    "/nodes",
    "/traffic",
    "/upgrades",
    "/notifications",
    "/quota-events",
]:
    req(path)
    req(path, key=None, status=401)
print(
    "PASS Hub",
    len(methods),
    "method/path pairs",
    len(all_routes),
    "shapes",
    negative,
    "404 without redirects",
)


def status(url, method, expected):
    assert re.fullmatch(r"http://127\.0\.0\.1:\d+/[^@]*", url)
    try:
        r = urlopen(
            Request(
                url,
                method=method,
                data=b"{}" if method == "POST" else None,
                headers={"Accept": "text/html", "Sec-Fetch-Mode": "navigate"},
            ),
            timeout=5,
        )
    except HTTPError as ex:
        r = ex
    assert r.status == expected, (url, r.status)


if os.environ.get("MONITOR_URL"):
    src = (root / "monitor-worker/src/ingress.rs").read_text()
    paths = re.findall(r'"(/[^"]+)"', src.split("const ROUTES:")[1].split("];")[0])
    assert len(paths) >= 9
    for path in paths:
        status(
            os.environ["MONITOR_URL"] + path, "POST" if path == "/live" else "GET", 405
        )
        for prefix in ["/v1", "/v2", "/api/v1"]:
            status(
                os.environ["MONITOR_URL"] + prefix + path,
                "GET" if path == "/live" else "POST",
                404,
            )
    print("PASS Worker", len(paths), "paths", 3 * len(paths), "negative")
for origin in os.environ.get("TEST_CONSOLES", "").split(","):
    if not origin:
        continue
    for path in [
        "/hosts",
        "/releases/1",
        "/subscriptions/1",
        "/upgrades",
        "/quota-events",
        "/notifications",
    ]:
        status(origin + path, "GET", 200)
        for prefix in ["/v1", "/v2", "/api/v1"]:
            status(origin + prefix + path, "GET", 404)
    print("PASS console", origin, "6 positive, 18 negative")
