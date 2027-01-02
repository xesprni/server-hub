"""Independent service receipt fixture, confined to the private loopback shop."""

import os
import sys
from contextlib import contextmanager
import subprocess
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


@contextmanager
def block_plan_writes():
    """Prove node resync can complete while a different Hub holds the plan lock."""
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
        p.stdin.write(
            "BEGIN; SELECT 'locked' FROM pg_advisory_xact_lock(hashtext('routing:mutations'));\n"
        )
        p.stdin.flush()
        try:
            assert p.stdout.readline().strip() == "locked"
            yield
        finally:
            p.stdin.write("ROLLBACK;\n")
            p.stdin.close()
            assert p.wait(timeout=10) == 0


if __name__ == "__main__":
    acknowledge(int(sys.argv[1]))
