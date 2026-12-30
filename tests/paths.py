"""Check the actual Axum route definitions and prefix rejection at runtime."""

import re
from pathlib import Path

from e2e import req

root = Path(__file__).resolve().parents[1]
src = (root / "hub-api/src/main.rs").read_text() + (
    root / "hub-api/src/node.rs"
).read_text()
paths = set(re.findall(r'"(/[^"\s]*)"', src))
paths = {p for p in paths if p != "/"}
assert len(paths) >= 40
for path in sorted(paths):
    assert not re.search(r"/v\d+(/|$)", path), path
    real = re.sub(r"\{[^}]+\}", "1", path)
    for prefix in ["/v1", "/v2", "/api/v1"]:
        req(prefix + real, key=None, status=404)
    if real.startswith("/api/"):
        req(real.replace("/api/", "/api/v2/"), key=None, status=404)
for directory in ["agent/src", "console/src", "monitor-worker", "deploy"]:
    for file in (root / directory).glob(
        "**/*" if directory != "monitor-worker" else "*"
    ):
        if file.is_file() and file.suffix in {
            ".rs",
            ".tsx",
            ".ts",
            ".js",
            ".toml",
            ".yaml",
            ".sh",
            ".json",
        }:
            assert not re.search(r"/v\d+(?:/|\b)", file.read_text()), file
for path in [
    "/me",
    "/roles",
    "/hosts",
    "/releases",
    "/subscriptions",
    "/nodes",
    "/traffic",
]:
    req(path)
    req(path, key=None, status=401)
print(
    "PASS",
    len(paths),
    "registered path shapes, three prefix negatives per path, external client prefix negatives and seven authenticated resources",
)
