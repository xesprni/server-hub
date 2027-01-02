"""Generate the deterministic, lockfile-wide inventory (including optional targets)."""

import json
import subprocess
import sys
from pathlib import Path

INDEX = Path("LICENSES/dependencies.tsv")
APPS = ["console", "portal", "monitor-worker"]


def rows():
    metadata = subprocess.check_output(
        ["cargo", "metadata", "--locked", "--format-version", "1"]
    )
    for pkg in json.loads(metadata)["packages"]:
        if not pkg["source"]:
            assert pkg["license"] == "GPL-3.0-only"
        if pkg["source"]:
            yield "cargo", pkg["name"], pkg["version"], pkg["license"]
    for app in APPS:
        lock = json.loads(Path(app, "package-lock.json").read_text())
        assert (
            lock["packages"][""]["license"]
            == json.loads(Path(app, "package.json").read_text())["license"]
            == "GPL-3.0-only"
        )
        for path, package in lock["packages"].items():
            if path:
                name = package.get("name", path.rsplit("node_modules/", 1)[-1])
                yield app, name, package["version"], package["license"]


def check_static(app):
    dist = Path(app, "dist")
    for p in [
        Path("LICENSE"),
        Path("THIRD_PARTY_NOTICES.md"),
        *Path("LICENSES").glob("*"),
    ]:
        assert p.read_bytes() == (dist / p).read_bytes(), p
    notices = json.loads((dist / "bundled-licenses.json").read_text())
    assert any(p["name"] == "react" and p["text"] for p in notices)
    if app == "portal":
        for name in ("ibm-plex-mono", "plus-jakarta-sans"):
            text = (dist / f"{name}-OFL.txt").read_text()
            assert "OPEN FONT LICENSE" in text.upper()
    print("PASS static notices", app, len(notices), "bundled packages")


if __name__ == "__main__":
    records = sorted(rows())
    assert all(license_id for *_, license_id in records) and __debug__
    data = "scope\tpackage\tversion\tlicense\n" + "".join(
        "\t".join(row) + "\n" for row in records
    )
    if sys.argv[1:] == ["--write"]:
        INDEX.write_text(data)
    else:
        assert INDEX.read_text() == data, (
            "Regenerate with --write after dependency changes"
        )
        for app in APPS[:2]:
            check_static(app)
    for scope in ["cargo", *APPS]:
        print(scope, sum(row[0] == scope for row in records))
