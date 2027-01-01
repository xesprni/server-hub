"""Real personal mail, shared publication and session boundaries (service_ci)."""

from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlencode
from uuid import uuid4
from service_center import Browser, create, sql, req, write
import json
import os

assert os.environ["TEST_SHOP"] == "disposable"
a, b = Browser(), Browser()
create(a)
create(b)
uid = a.call("/me")["id"]
content = {
    lang: dict(title=lang, body="body")
    for lang in ["zh-CN", "zh-TW", "en", "ko", "ja", "ru"]
}


def publish():
    ident = write("announcements", dict(expected=0, translations=content))["id"]
    before = counts()
    write("announcements/" + ident + "/publish", dict(expected=1))
    assert before == counts()
    assert (
        sql(
            f"SELECT count(*) FROM portal.announcements WHERE published AND id='{ident}' AND revision=2"
        )
        == "1"
    )
    return ident


def counts():
    return sql(
        "SELECT (SELECT count(*) FROM portal.announcement_reads),(SELECT count(*) FROM portal.inbox_items)"
    )


def mark(user, mid, status=200):
    return user.call("/inbox/" + mid + "/read", {}, status, key=str(uuid4()))


def unread(user):
    count = user.call("/inbox/unread")
    assert count == {"unread": user.call("/inbox")["unread"]}
    return count["unread"]


assert sql("SELECT count(*) FROM portal.customers WHERE verified") == "2"
first = publish()
assert counts() == "0|0"
sql("""INSERT INTO portal.customers(id,email,password_phc,locale,verified)
 SELECT gen_random_uuid(),'sample'||i||'@example.test','$argon2id$fixture','en',true FROM generate_series(1,10000)i""")
second = publish()
assert counts() == "0|0"
assert sql("SELECT count(*) FROM portal.customers WHERE verified") == "10002"
c = Browser()
create(c)
assert unread(a) == unread(b) == unread(c) == 2
mid = a.call("/inbox")["items"][0]["id"]
with ThreadPoolExecutor(max_workers=4) as pool:
    list(pool.map(lambda _: mark(a, mid), range(4)))
assert counts() == "1|0" and unread(a) == 1 and unread(b) == 2
write("announcements/" + second + "/withdraw", dict(expected=2))
for user in (a, b, c):
    assert unread(user) == 1
    mark(user, mid, 404)
    assert user.call("/inbox?id=" + mid)["selected"] is None
    assert all(m["id"] != mid for m in user.call("/inbox")["items"])
write("announcements/" + second + "/publish", dict(expected=3))
mark(a, mid, 404)
assert unread(a) == 2
print(
    "PASS publish at 2 and 10002 verified customers: one master update, zero personal rows, zero copied bodies, late registration and withdrawal",
    flush=True,
)

for i in range(19):
    publish()
    if i % 3 == 0:
        write(
            "customers/" + uid + "/notify",
            dict(expected=a.call("/me")["revision"], translations=content),
        )
assert unread(a) == 28 and unread(b) == 21
pages = [req("/commerce/announcements?offset=" + str(i)) for i in (0, 20)]
assert (
    list(map(len, pages)) == [20, 1] and len({x["id"] for p in pages for x in p}) == 21
)
sql("""UPDATE portal.inbox_items SET created_at='2025-01-01';
UPDATE portal.announcements SET published_at='2025-01-01'""")
first_page = a.call("/inbox")["items"]
second_page = a.call("/inbox?offset=20")["items"]
assert len({m["id"] for m in first_page + second_page}) == 28
edge = first_page[-1]
publish()
cursor = urlencode(
    dict(offset=20, stamp=edge["created_at"], anchor=edge["id"], direction="older")
)
after = a.call("/inbox?" + cursor)
assert after["offset"] == 21 and after["items"] == second_page


# Issued cursors retain full timestamp precision and the UUID tie-breaker.
def page_from(item, **extra):
    return "/inbox?" + urlencode(
        dict(anchor=item["id"], stamp=item["created_at"], **extra)
    )


assert a.call(page_from(edge)) == after
newer = a.call(page_from(second_page[0], direction="newer"))
assert newer["offset"] == 1 and newer["items"] == first_page
assert a.call("/inbox?offset=21")["items"] == second_page
guest = Browser()
invalid = [
    "/inbox?direction=",
    "/inbox?direction=Older",
    "/inbox?direction=older&direction=newer",
    page_from(edge, direction="sideways"),
    page_from(edge, direction="newer "),
    "/inbox?stamp=not-a-date",
    "/inbox?anchor=broken",
    "/inbox?anchor=" + edge["id"],
    "/inbox?stamp=" + edge["created_at"].replace("+", "%2B"),
]
for stamp in (
    "",
    "infinity",
    "bad",
    "0000-01-01T00:00:00Z",
    "2026-02-30T00:00:00Z",
    "2026-01-01T00:00:00+25:00",
    "2026-01-01T00:00:00-16:00",
    "999999-05-03T00:00:00Z",
):
    invalid.append("/inbox?" + urlencode(dict(anchor=edge["id"], stamp=stamp)))
for path in invalid:
    assert guest.call(path, status=401)["code"] == "SESSION_EXPIRED"
    assert a.call(path, status=400)["code"] == "INVALID_INPUT"
print(
    "PASS authenticated cursor validation",
    len(invalid),
    "pairs 401/400, older, newer, omitted direction and offset",
    flush=True,
)
a.call("/inbox/read-all", {}, key=str(uuid4()))
assert unread(a) == 0 and unread(b) == 22
assert len(a.call("/inbox?filter=system")["items"]) == 20
assert sql("SELECT count(*) FROM portal.inbox_items WHERE notice_id IS NULL") == "7"
print(
    "PASS tied timestamps, stable anchored mixed paging during publish, admin pages 20+1, independent concurrent reads and mark-all",
    flush=True,
)


def age(minutes):
    return sql(
        f"UPDATE portal.sessions SET last_seen=clock_timestamp()-interval '{minutes} minutes' WHERE customer_id='{uid}' AND NOT revoked RETURNING last_seen"
    )


def seen():
    return sql(
        f"SELECT last_seen FROM portal.sessions WHERE customer_id='{uid}' AND NOT revoked"
    )


old = age(29)
for _ in range(4):
    assert a.call("/inbox/unread") == {"unread": 0}
    for url in ("/auth/context", "/inbox", "/services", "/orders?status=paid"):
        a.call(url, passive=True)
    assert seen() == old
a.call("/inbox")
assert old != seen()
old = age(30)
a.call(invalid[-1], status=401)
for url in ("/inbox/unread", "/services", "/inbox", "/orders"):
    a.call(url, status=401)
    assert seen() == old
for expr in ["revoked=true", "expires_at=now()"]:
    sql(f"UPDATE portal.sessions SET last_seen=now(),{expr} WHERE customer_id='{uid}'")
    a.call("/inbox/unread", status=401)
    sql(
        f"UPDATE portal.sessions SET revoked=false,expires_at=now()+interval '1 day' WHERE customer_id='{uid}'"
    )
sql(f"UPDATE portal.customers SET frozen=true WHERE id='{uid}'")
a.call("/inbox/unread", status=401)
a.call(invalid[0], status=401)
print(
    "PASS passive 29-minute session unchanged, active inbox refresh, natural idle, expired, revoked and frozen rejected"
)
