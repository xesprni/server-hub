"""Independent service receipt fixture, confined to the private loopback shop."""

import os
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import subprocess
from time import sleep
from portal_db import sql
from isolated import local_pg


# Populate a valid per-credential acknowledgment for every entitled user
# without extracting any of the node credentials.
def acknowledge(physical):
    assert (
        __debug__
        and local_pg()
        and os.environ["TEST_SHOP"] == "disposable"
        and isinstance(physical, int)
        and physical > 0
    )
    sql(f"""UPDATE nodes n SET kernel_running=true,seen=extract(epoch FROM now())::bigint,
    ack_at=extract(epoch FROM now())::bigint+2,synced=extract(epoch FROM now())::bigint,
    applied_ids=ARRAY(SELECT subscription FROM entitlements WHERE node=n.id),
    credential_proofs=(SELECT jsonb_object_agg(subscription::text,
       encode(sha256(convert_to('hub-applied:'||subscription||':'||credential,'UTF8')),'hex'))
       FROM entitlements WHERE node=n.id)
    WHERE n.id={physical}""")


PLAN_LOCK = "pg_advisory_xact_lock(hashtext('routing:mutations'))"


def block_plan_writes():
    """Prove node resync can complete while a different Hub holds the plan lock."""
    return hold(PLAN_LOCK)


@contextmanager
def hold(source):
    engine, _ = local_pg()
    cmd = [
        *engine[:-1],
        "-i",
        engine[-1],
        "psql",
        "-U",
        "postgres",
        "-d",
        "hub",
        "-XAtq",
        "-v",
        "ON_ERROR_STOP=1",
    ]
    with subprocess.Popen(
        cmd,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
    ) as p:
        p.stdin.write(f"BEGIN; SELECT (SELECT pg_backend_pid() FROM {source});\n")
        p.stdin.flush()
        try:
            yield int(p.stdout.readline())
        finally:
            p.stdin.write("ROLLBACK;\n")
            p.stdin.close()
            assert p.wait(timeout=10) == 0


def in_order(first, second, action):
    """Observe a real lock wait, then verify the second row is still free."""
    with ThreadPoolExecutor(1) as worker:
        with hold(first) as pid:
            request = worker.submit(action)
            for _ in range(40):
                if (
                    sql(
                        f"SELECT EXISTS(SELECT FROM pg_stat_activity WHERE usename='hub_app' AND {pid}=ANY(pg_blocking_pids(pid)))"
                    )
                    == "t"
                ):
                    break
                assert not request.done()
                sleep(0.05)
            else:
                raise AssertionError("request never waited for the first lock")
            assert sql(f"SELECT 1 FROM {second} FOR UPDATE NOWAIT") == "1"
        return request.result()


if __name__ == "__main__":
    acknowledge(int(sys.argv[1]))
