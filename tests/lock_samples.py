"""Only aggregate wait types. No query text, binding or credentials leave PostgreSQL."""

import subprocess, threading, re
from collections import defaultdict


def observe(docker, databases):
    assert len(databases) == 2 and all(
        re.fullmatch("compare_(before|after)_[a-f0-9]{8}", d) for d in databases
    )
    query = """SELECT datname,count(*),count(*) FILTER(WHERE wait_event_type='Lock'),
 count(*) FILTER(WHERE wait_event_type='Lock' AND query LIKE '%%FROM "nodes"%%'),
 count(*) FILTER(WHERE wait_event_type='Lock' AND query LIKE '%%WITH prior%%')
 FROM pg_stat_activity WHERE datname IN ('%s','%s') AND usename='hub_app' AND state='active' GROUP BY datname;""" % tuple(
        databases
    )
    p = subprocess.Popen(
        docker[:-1]
        + ["-i", docker[-1], "psql", "-XAt", "-U", "postgres", "-d", "postgres"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    p.stdin.write(query + "\n\\watch interval=0.01 count=1300\n")
    p.stdin.close()
    values = defaultdict(lambda: [0] * 5)

    def read():
        for row in p.stdout:
            fields = row.strip().split("|")
            if len(fields) == 5 and fields[0] in databases:
                counts = values[fields[0]]
                counts[0] += 1
                for n, x in enumerate(fields[1:]):
                    counts[n + 1] += int(x)

    thread = threading.Thread(target=read, daemon=True)
    thread.start()
    return p, thread, values


def results(value):
    p, thread, stats = value
    p.wait(timeout=25)
    thread.join(timeout=3)
    assert len(stats) == 2
    for k, values in stats.items():
        print(
            k,
            "active polls; sessions active / waiting on locks / nodes / charge:",
            *values,
        )
