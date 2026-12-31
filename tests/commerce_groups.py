"""Exercise the actual host onboarding path under independent commercial grants."""

from lab import agent, adopt, req, role, prefix
from commerce import offer, write
from portal_db import sql


def hosted():
    name = prefix + "-managed"
    host = prefix + "-private"
    agent_key = agent(host, prefix, ["discover", "deploy"])
    req("/hosts/" + host + "/tasks", {"op": "discover"})
    task = req("/agent/poll", {"protocol": 1}, agent_key)["task"]
    req(
        "/agent/result",
        {
            "protocol": 1,
            "id": task["id"],
            "result": {
                "ok": True,
                "data": {
                    "engines": {"systemd": "ready"},
                    "instances": [
                        dict(
                            id="app",
                            runtime="systemd",
                            source="lab",
                            kind="package",
                            version="old",
                            recoverable=True,
                            ready=True,
                        )
                    ],
                },
            },
        },
        agent_key,
    )
    adopt(host, "app")
    for i, group in enumerate(
        [name, name, prefix + "-disabled", prefix + "-foreign", prefix + "-revoked"]
    ):
        n = req(
            "/nodes",
            dict(
                name=prefix + str(i),
                grp=group,
                host=host,
                service="app",
                enabled=i != 2,
                address="127.0.0.1",
                port=32000 + i,
            ),
        )
        if i == 4:
            sql("UPDATE public.nodes SET revoked=true WHERE id=" + str(n["id"]))
    writer = role(
        "commerce",
        [
            "commerce.products.read",
            "commerce.products.write",
            "commerce.pricing.write",
            "commerce.products.publish",
        ],
        [name, prefix + "-disabled", prefix + "-revoked"],
    )
    me = req("/me", key=writer)
    assert "hosts" not in me["permissions"] and "admin" not in me["permissions"]
    for path in ["/nodes", "/node-groups", "/hosts", "/hosts/" + host]:
        req(path, key=writer, status=403)
    data = req("/commerce/products", key=writer)
    assert data == {"groups": [name], "items": [], "plans": []}
    item = offer(name)
    for suffix, status in [("foreign", 403), ("disabled", 400), ("revoked", 400)]:
        write(
            "products",
            dict(expected=0, product=dict(item, group_code=prefix + "-" + suffix)),
            writer,
            status,
        )
    record = write("products", dict(expected=0, product=item), writer)
    path = "products/" + record["id"]
    write(path, dict(expected=1, product=dict(item, position=7)), writer, method="PUT")
    write(path + "/visibility", dict(expected=2, listed=True), writer)
    other = role("other", me["permissions"], [prefix + "-foreign"])
    assert not req("/commerce/products", key=other)["items"]
    write(path, dict(expected=3, product=item), other, 403, method="PUT")
    write(path + "/visibility", dict(expected=3, listed=False), writer)
    write(path + "/remove", dict(expected=4), writer)
    print(
        "PASS hosted commerce-only group discovery, deduplication, editing, publishing and denied operational and cross-group access"
    )
    return writer, name


if __name__ == "__main__":
    hosted()
