"""Race real API requests against committed credential and authorization changes."""

import secrets
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from portal_auth import Browser, create, latest, session_name
from portal_db import db, docker, sql


def race(count, action):
    ready = Barrier(count)

    def together(i):
        ready.wait(timeout=10)
        return action(i)

    with ThreadPoolExecutor(max_workers=count) as pool:
        return list(pool.map(together, range(count)))


def interrupt(customer, request, update):
    """KEY SHARE permits the initial read but blocks the final FOR UPDATE."""
    with subprocess.Popen(
        docker[:-1]
        + [
            "-i",
            db,
            "psql",
            "-XAtq",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "postgres",
            "-d",
            "hub",
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
    ) as blocker:

        def query(q):
            blocker.stdin.write(q + ";\n")
            blocker.stdin.flush()
            return blocker.stdout.readline().strip()

        assert (
            query(
                f"BEGIN; SELECT 1 FROM portal.customers WHERE id='{customer}' FOR KEY SHARE"
            )
            == "1"
        )
        with ThreadPoolExecutor(max_workers=1) as pool:
            job = pool.submit(request)
            try:
                for _ in range(250):
                    if (
                        query(
                            "SELECT EXISTS(SELECT FROM pg_stat_activity WHERE usename='portal_runtime' AND pg_backend_pid()=ANY(pg_blocking_pids(pid)))"
                        )
                        == "t"
                    ):
                        break
                    time.sleep(0.02)
                else:
                    raise AssertionError("write transaction did not reach the recheck")
                assert query(update + "; COMMIT; SELECT 1") == "1"
            finally:
                blocker.stdin.close()
                blocker.wait(timeout=5)
            job.result()


def exercise():
    primary = Browser()
    account = create(primary)
    clients = [Browser() for _ in range(8)]
    rows = race(8, lambda i: clients[i].call("/auth/login", account))
    assert len({p["id"] for p in rows}) == 1 and len(primary.call("/me/sessions")) == 9
    for b in clients:
        b.context()
    for i in range(10):
        clients[i % 8].call("/me/mfa/confirm", {"otp": "invalid"}, 409)
    primary.call("/me/mfa/confirm", {"otp": "invalid"}, 429)
    print(
        "PASS eight simultaneous logins; customer MFA budget spans nine independent sessions"
    )

    a = Browser()
    user = create(a)
    id = a.call("/me")["id"]
    prior = Browser()
    prior.cookies = a.cookies.copy()
    a.call("/auth/login", user)
    a.context()
    assert a.cookies[session_name] != prior.cookies[session_name]
    prior.call("/me", status=401)
    interrupt(
        id,
        lambda: Browser().call("/auth/login", user, 401),
        f"UPDATE portal.customers SET frozen=true,revision=revision+1 WHERE id='{id}'",
    )
    sql(f"UPDATE portal.customers SET frozen=false,revision=revision+1 WHERE id='{id}'")
    assert len(a.call("/me/sessions")) == 1
    interrupt(
        id,
        lambda: a.call("/me/password", dict(user, next=secrets.token_hex(18)), 401),
        f"UPDATE portal.sessions SET revoked=true WHERE customer_id='{id}' AND NOT revoked",
    )
    a.call("/me", status=401)
    b = Browser()
    b.call("/auth/login", user)
    b.context()
    # A different salted PHC is also a changed credential version.
    interrupt(
        id,
        lambda: Browser().call("/auth/login", user, 401),
        f"UPDATE portal.customers SET password_phc=(SELECT password_phc FROM portal.customers WHERE id='{rows[0]['id']}') WHERE id='{id}'",
    )
    assert len(b.call("/me/sessions")) == 1
    print(
        "PASS replacement cookie, freeze, password version and session revocation during authentication"
    )

    b.call("/auth/recovery", {"email": user["email"]}, 202)
    proof = latest(user["email"], "reset")
    attempts = [
        dict(email=user["email"], code=proof, next=secrets.token_hex(18))
        for _ in range(2)
    ]
    browsers = [Browser(), Browser()]

    def confirm(i):
        return browsers[i].call("/auth/recovery/confirm", attempts[i], (204, 422))

    results = race(2, confirm)
    assert results.count(None) == 1 and [r["code"] for r in results if r] == [
        "INVALID_CODE"
    ]
    winner = attempts[results.index(None)]["next"]
    b.call("/me", status=401)
    Browser().call("/auth/login", dict(user, password=winner))
    print(
        "PASS concurrent reset consumes exactly one proof and revokes the old session"
    )


if __name__ == "__main__":
    exercise()
