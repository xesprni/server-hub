"""List explicit method/path pairs on each public listener, including mounts."""

import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]


def api_routes(src, name):
    routes = []
    sources = sorted(src.rglob("*.rs"))
    mounted = (src / "lib.rs").read_text()
    for file in sources:
        code = file.read_text()
        assert ".nest(" not in code and ".nest_service(" not in code, file
        listener = (
            "display"
            if file.relative_to(src).as_posix()
            in {"display/stream.rs", "controller/display.rs"}
            else name
        )
        if name == "portal" and file.relative_to(src).as_posix() == "payments/presenter.rs":
            listener = "hook"
            assert "portal_api::private(" in (src / "main.rs").read_text()
        methods = re.findall(r'\(\s*"(get|post|put|patch|delete)",\s*"(/[^"]+)"', code)
        direct = re.findall(
            r'\.route\(\s*"(/[^"]*)",\s*(?:axum::routing::)?(get|post|put|patch|delete)\(',
            code,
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
        if file.name == "routes.rs" and methods:
            assert f".merge({file.parent.name}::routes())" in mounted, file
            if groups:
                assert ".merge(protocol())" in code, file
        if groups or "admin::<" in code or "for (method, path, op)" in code:
            # Include every literal route shape in each router, even if its syntax changes.
            registered = code.split("async fn ready")[0].split("fn add_query")[0]
            literals = set(re.findall(r'"(/[^"\s]+)"', registered))
            assert literals == {path for _, path in methods}, file
        routes.extend((listener, method.upper(), path) for method, path in methods)

    return routes


def inventory(base):
    routes = api_routes(base / "hub-api/src", "hub")
    if (base / "portal-api/src").is_dir():
        routes.extend(api_routes(base / "portal-api/src", "portal"))
    worker = (base / "monitor-worker/src/ingress.rs").read_text()
    paths = re.findall(r'"(/[^"]+)"', worker.split("const ROUTES:")[1].split("];")[0])
    assert 'if path == "/live"' in worker
    assert re.findall(r"req.method\(\) != Method::(\w+)", worker) == ["Get", "Post"]
    handlers = list((base / "monitor-worker").glob("*/routes.js"))
    if handlers:
        internal = [
            p for f in handlers for p in re.findall(r'"(/[^"]+)":', f.read_text())
        ]
        assert sorted(paths) == sorted(internal), internal
    routes.extend(("worker", "GET" if p == "/live" else "POST", p) for p in paths)
    assert len(routes) == len(set(routes))
    shapes = {
        (label, verb, re.sub(r"\{[^}]+\}", "{}", path)) for label, verb, path in routes
    }
    assert len(shapes) == len(routes)
    assert all(not re.search(r"/v\d+(/|$)", path) for _, _, path in routes)
    return sorted(routes)


def manifest(base):
    return "".join(
        f"{label}\t{method}\t{path}\n" for label, method, path in inventory(base)
    )


if __name__ == "__main__":
    print(manifest(Path(sys.argv[1]) if len(sys.argv) > 1 else root), end="")
