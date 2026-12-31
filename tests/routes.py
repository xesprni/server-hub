"""List explicit method/path pairs on each public listener, including mounts."""

import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]


def inventory(base):
    src = base / "hub-api/src"
    routes = []
    sources = sorted(src.rglob("*.rs"))
    for file in sources:
        code = file.read_text()
        assert ".nest(" not in code and ".nest_service(" not in code, file
        listener = "display" if "/board.js" in code else "hub"
        methods = re.findall(r'\(\s*"(get|post|put|patch)",\s*"(/[^"]+)"', code)
        direct = re.findall(
            r'\.route\(\s*"(/[^"]*)",\s*(?:axum::routing::)?(get|post|put|patch)\(', code
        )
        methods.extend((method, path) for path, method in direct)
        groups = re.findall(
            r"for path in \[([\s\S]+?)\] \{\s*router = router.route\(path, (get|post)\(rest\)\)",
            code,
        )
        for group, method in groups:
            methods.extend((method, path) for path in re.findall(r'"(/[^"]+)"', group))
        assert code.count(".route(") == len(direct) + len(groups) + code.count(
            ".route(path, r.layer("
        ), file
        routes.extend((listener, method.upper(), path) for method, path in methods)

    worker = (base / "monitor-worker/src/ingress.rs").read_text()
    paths = re.findall(r'"(/[^"]+)"', worker.split("const ROUTES:")[1].split("];")[0])
    assert 'if path == "/live"' in worker
    assert re.findall(r"req.method\(\) != Method::(\w+)", worker) == ["Get", "Post"]
    routes.extend(("worker", "GET" if p == "/live" else "POST", p) for p in paths)
    assert len(routes) == len(set(routes))
    assert all(not re.search(r"/v\d+(/|$)", path) for _, _, path in routes)
    return sorted(routes)


def manifest(base):
    return "".join(f"{label}\t{method}\t{path}\n" for label, method, path in inventory(base))


if __name__ == "__main__":
    print(manifest(Path(sys.argv[1]) if len(sys.argv) > 1 else root), end="")
