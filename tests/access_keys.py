"""Independent customers race access changes only in disposable service_ci."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4
from service_center import Browser, fixture, sql, pull

c, uid, sid, other = fixture()
path = "/services/" + sid + "/"
ops = ["links/reveal", "links/rotate", "credentials/reset"]


def version():
    return c.call(path + "usage")["access_version"]


def state():
    return sql(f"""SELECT access_version,issuance,(SELECT count(*) FROM portal.inbox_items
        WHERE customer_id='{uid}'),(SELECT count(*) FROM portal.shop_requests WHERE customer_id='{uid}')
        FROM portal.customer_services WHERE id='{sid}'""")


for op in ops:
    args = dict(mode="nodes", confirm=True, expected=version())
    key = str(uuid4())
    result = c.call(path + op, args, key=key)
    old = state()
    for other_op in ops:
        if op == other_op:
            assert c.call(path + op, args, key=key) == result
        else:
            c.call(path + other_op, args, 409, key=key)
        assert old == state()
    # Restore the historical operation-blind hash. A confirmed command is
    # ambiguous forever, even if the current version has not advanced.
    sql(f"""UPDATE portal.shop_requests SET request_hash=sha256(convert_to(jsonb_build_object(
        'id','{sid}','mode','nodes','confirm',true,'expected',{args["expected"]})::text,'UTF8'))
        WHERE customer_id='{uid}' AND command_key='{key}'""")
    for candidate in ops:
        c.call(path + candidate, args, 409, key=key)
        assert old == state()
    pull(result["url"])

v = version()
barrier = Barrier(3)
key = str(uuid4())


def compete(op):
    b = Browser()
    b.cookies = c.cookies.copy()
    barrier.wait()
    return b.call(
        path + op, dict(mode="nodes", confirm=True, expected=v), (200, 409), key=key
    )


with ThreadPoolExecutor(max_workers=3) as pool:
    replies = list(pool.map(compete, ops))
assert sum("url" in r for r in replies) == 1
assert sum("code" in r for r in replies) == 2
assert version() == v + int("url" not in replies[0])
assert (
    sql(
        f"SELECT count(*) FROM portal.shop_requests WHERE customer_id='{uid}' AND command_key='{key}'"
    )
    == "1"
)
print(
    "PASS six cross-operation conflicts, three same-operation replays, nine legacy refusals and one concurrent winner"
)
