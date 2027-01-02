"""An empty selected file must not replace a working multi-file version."""


def check_activation(req):
    from routing_samples import bind, change, create, member, preview, team, sync, write
    from routing_materials import link

    source = create("native-input", "vacant")
    vacant = source["version"]
    write("native-input", "healthy")
    source = sync(source)
    plan = {
        "name": "Snapshot guard",
        "group": team,
        "enabled": True,
        "spec": {
            "client": "mihomo",
            "mode": "manual",
            "terminal": "Final",
            "sources": [bind(source, "DIRECT")],
        },
    }
    proof = preview(plan)
    saved = req("/routing/plans", dict(plan, versions=proof["versions"]), member)
    signed = link(req, saved, "classical")
    before = req(signed, key=None, raw=True)
    assert b"healthy.example" in before
    write("native-input", "vacant")
    failed = sync(source)
    assert (
        failed["version"] == source["version"]
        and failed["error"] == "empty_bound_input"
    )
    assert req(signed, key=None, raw=True) == before
    change(failed, {"version": vacant}, "/rollback", 409)
    write("native-input", "new")
    new = sync(failed)
    assert b"new.example" in req(signed, key=None, raw=True)
    change(new, {"version": source["version"]}, "/rollback")
    assert req(signed, key=None, raw=True) == before
    print(
        "PASS partial empty V2Fly update held, previous invalid rollback denied, healthy rollback"
    )
