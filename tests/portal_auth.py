"""Direct API checks against a disposable local binary built with local-mailbox."""

import base64, hmac, json, os, re, secrets, struct, time
from urllib.request import Request, build_opener, ProxyHandler
from urllib.error import HTTPError
from pathlib import Path
from portal_db import sql

root = os.environ["TEST_PORTAL"]
origin = os.environ["PORTAL_ORIGIN"]
for site in (root, origin):
    assert re.fullmatch(r"http://127\.0\.0\.1:\d+", site)
session_name = "local_portal_" + origin.split(":")[-1]
mail = Path(os.environ["PORTAL_MAILBOX"])
assert mail.is_dir() and mail.stat().st_mode & 0o077 == 0


class Browser:
    def __init__(self):
        self.cookies = {}
        self.http = build_opener(ProxyHandler({}))
        self.context()

    def context(self):
        return self.call("/auth/context")

    def call(
        self,
        path,
        body=None,
        status=200,
        csrf=True,
        source=origin,
        method=None,
        key=None,
        passive=False,
    ):
        headers = {
            "Cookie": "; ".join(k + "=" + v for k, v in self.cookies.items()),
            "Origin": source,
            "Content-Type": "application/json",
        }
        if passive:
            headers["X-Portal-Poll"] = "1"
        if key:
            headers["Idempotency-Key"] = key
        if csrf:
            headers["X-Portal-Csrf"] = self.cookies.get(session_name + "-xsrf", "")
        try:
            response = self.http.open(
                Request(
                    root + path,
                    data=None if body is None else json.dumps(body).encode(),
                    method=method,
                    headers=headers,
                ),
                timeout=6,
            )
        except HTTPError as err:
            response = err
        if isinstance(status, tuple):
            assert response.status in status, (path, response.status, status)
        else:
            assert response.status == status, (path, response.status, status)
        assert response.headers["Referrer-Policy"] == "no-referrer"
        assert "no-store" in response.headers["Cache-Control"]
        for cookie in response.headers.get_all("Set-Cookie", []):
            key, value = cookie.split(";")[0].split("=", 1)
            if key == session_name:
                assert "HttpOnly" in cookie and "SameSite=Lax" in cookie
            self.cookies[key] = value
        data = response.read()
        if response.status >= 400:
            assert json.loads(data)["request_id"] == response.headers["x-request-id"]
            assert set(json.loads(data)) == {"code", "params", "request_id"}
        if data:
            return json.loads(data)


def latest(address, purpose):
    for path in sorted(
        mail.glob("*.json"), key=lambda p: p.stat().st_mtime_ns, reverse=True
    ):
        item = json.loads(path.read_text())
        if item["email"] == address and item["purpose"] == purpose:
            assert path.stat().st_mode & 0o777 == 0o600
            return item["code"]
    raise AssertionError("no local delivery")


def otp(seed):
    counter = int(time.time()) // 30
    mac = hmac.digest(base64.b32decode(seed), struct.pack(">Q", counter), "sha1")
    return "%06d" % (
        (struct.unpack_from(">I", mac, mac[-1] & 15)[0] & 0x7FFFFFFF) % 1000000
    )


def create(b):
    account = dict(
        email=secrets.token_hex(10) + "@example.test",
        password=secrets.token_hex(18),
        locale="zh-TW",
    )
    assert not b.call("/auth/register", account, 202)
    code = latest(account["email"], "verify")
    b.call("/auth/login", account, 401)
    b.call("/auth/verifications/confirm", dict(account, code="bad"), 422)
    b.call("/auth/verifications/confirm", dict(account, code=code), 204)
    b.call("/auth/verifications/confirm", dict(account, code=code), 422)
    profile = b.call("/auth/login", account)
    assert profile["locale"] == "zh-TW"
    assert b.context()["profile"] == profile
    return account


if __name__ == "__main__":
    a, b, c = Browser(), Browser(), Browser()
    a.call("/auth/register", {}, 403, False)
    a.call("/auth/register", {}, 403, True, "https://wrong.invalid")
    a.call("/auth/register", dict(email="me@example.test", password="weak"), 422)
    user = create(a)
    foreign = create(c)
    b.call("/auth/login", user)
    b.call("/auth/logout", {}, 403)
    b.context()
    me = a.call("/me")
    assert (
        sql(
            "SELECT password_phc LIKE '$argon2id$%' FROM portal.customers WHERE id='"
            + me["id"]
            + "'"
        )
        == "t"
    )
    preferences = dict(
        nickname="Test", locale="en", timezone="Asia/Taipei", revision=me["revision"]
    )
    a.call("/me", preferences, method="PATCH")
    a.call("/me", preferences, 409, method="PATCH")
    a.call("/me", dict(preferences, id=me["id"]), 400, method="PATCH")
    sessions = a.call("/me/sessions")
    assert len(sessions) == 2
    path = (
        "/me/sessions/"
        + next(s["id"] for s in sessions if not s["current"])
        + "/revoke"
    )
    c.call(path, {}, 404)
    a.call(path, {}, 204)
    b.call("/me", status=401)
    a.call("/me/mfa/enroll", dict(password="wrong"), 401)
    seed = a.call("/me/mfa/enroll", user)["seed"]
    a.call("/me/mfa/confirm", dict(otp="bad"), 422)
    value = otp(seed)
    old = Browser()
    old.cookies = a.cookies.copy()
    codes = a.call("/me/mfa/confirm", dict(otp=value))["codes"]
    assert old.cookies[session_name] != a.cookies[session_name]
    old.call("/me", status=401)
    b.call("/auth/login", user, 401)
    b.call("/auth/login", dict(user, otp=value), 422)
    b.call("/auth/login", dict(user, otp=codes[0]))
    b.context()
    b.call("/auth/login", dict(user, otp=codes[0]), 422)
    a.call("/me/sessions/revoke-others", {}, 204)
    b.call("/me", status=401)
    new = secrets.token_hex(18)
    a.call("/me/password", dict(user, next=new, otp=codes[1]), 204)
    a.call("/me", status=401)
    a.context()
    a.call("/auth/recovery", dict(email=user["email"]), 202)
    reset = dict(
        email=user["email"],
        code=latest(user["email"], "reset"),
        next=secrets.token_hex(18),
    )
    a.call("/auth/recovery/confirm", reset, 204)
    a.call("/auth/recovery/confirm", reset, 422)
    user["password"] = reset["next"]
    a.call("/auth/login", user, 401)
    a.call("/auth/login", dict(user, otp=codes[2]))
    a.context()
    old.cookies = a.cookies.copy()
    a.call("/me/mfa/disable", dict(user, otp=codes[3]))
    assert old.cookies[session_name] != a.cookies[session_name]
    old.call("/me", status=401)
    assert not a.call("/me")["enrolled"]
    assert {
        "login",
        "verify",
        "enabled",
        "password",
        "reset",
        "disabled",
        "failed",
    } <= {r["action"] for r in a.call("/me/security")}
    a.call("/auth/logout", {}, 204)
    a.call("/me", status=401)
    uid = c.call("/me")["id"]
    sql(f"UPDATE portal.sessions SET shop_proof=NULL WHERE customer_id='{uid}'")
    for _ in range(2):
        assert c.context()["profile"] is None
        c.call("/cart", status=401)
    c.call("/auth/login", foreign)
    assert c.context()["profile"]["id"] == uid and c.call("/cart")["items"] == []
    print("PASS legacy session stays signed out across context/shop until login")
    for _ in range(5):  # registration already used one send
        c.call("/auth/recovery", foreign, 202)
    c.call("/auth/recovery", foreign, 429)
    print(
        "PASS CSRF, Origin, Argon2id, verification, reset, login, TOTP, recovery, replay, session ownership, preferences, events and limits"
    )
