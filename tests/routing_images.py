"""Verify both final container stages. Optionally inspect local BuildKit exports."""

import sys
import tarfile
from pathlib import Path


def assets():
    return [
        Path("LICENSE"),
        Path("THIRD_PARTY_NOTICES.md"),
        *sorted(Path("LICENSES").glob("*")),
    ]


def check(name):
    stage = (
        Path("deploy/Dockerfile")
        .read_text()
        .split(" AS " + name + "\n", 1)[1]
        .split("\nFROM ")[0]
    )
    for source in ("THIRD_PARTY_NOTICES.md", "LICENSES/"):
        assert (
            f"COPY {source} /usr/share/licenses/server-hub/{'LICENSES/' if source.endswith('/') else ''}\n"
            in stage
        )
    assert "COPY LICENSE /usr/share/licenses/server-hub/LICENSE\n" in stage
    assert 'LABEL org.opencontainers.image.licenses="GPL-3.0-only"' in stage
    assert f"/usr/local/bin/{name}-api" in stage


def inspect(name, path):
    with tarfile.open(path) as archive:
        binary = archive.extractfile(f"usr/local/bin/{name}-api").read()
        assert not any(
            any(name in item.split("/") for name in (".git", ".env", ".local"))
            for item in archive.getnames()
            if item.startswith(("usr/share/licenses/server-hub", "src/"))
        )
        raw = Path("shared/src/routing/recipes.json").read_bytes()
        assert (raw in binary) == (name == "hub")
        assert b"leon4z/proxy-routing" not in binary
        crates = archive.extractfile(
            "usr/share/licenses/server-hub/crate-notices.txt"
        ).read()
        assert b"## httpdate " in crates and b"## tokio " in crates
        assert b"### Apache-2.0.txt" in crates and b"### MIT.txt" in crates
        assert not any(p in crates for p in (b"/Users/", b"/private/var/"))
        for p in assets():
            member = archive.getmember("usr/share/licenses/server-hub/" + str(p))
            assert (
                member.isfile()
                and member.mode & 0o004
                and archive.extractfile(member).read() == p.read_bytes()
            )
    print("PASS", name, "final filesystem, notices and license bytes")


if __name__ == "__main__":
    assert __debug__
    from hashlib import sha256

    assert (
        sha256(Path("LICENSE").read_bytes()).hexdigest()
        == "3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986"
    )
    assert Path("LICENSE").read_bytes() == Path("LICENSES/GPL-3.0.txt").read_bytes()
    lines = Path(".dockerignore").read_text().splitlines()
    assert all(
        "!" + p in lines
        for p in ("LICENSE", "LICENSES", "LICENSES/**", "THIRD_PARTY_NOTICES.md")
    )
    for i, name in enumerate(("hub", "portal"), 1):
        check(name)
        if len(sys.argv) > 1:
            inspect(name, sys.argv[i])
    print("PASS license build context and both final stages")
