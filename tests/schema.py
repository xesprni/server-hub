"""Check every mapped table column against the isolated PostgreSQL catalog."""

import re
import subprocess
from pathlib import Path

from isolated import local_pg

docker, _ = local_pg()
catalog = subprocess.check_output(
    docker
    + [
        "psql",
        "-U",
        "postgres",
        "-XAt",
        "-d",
        "hub",
        "-c",
        "select c.table_name,c.column_name,c.is_nullable from information_schema.columns c join information_schema.tables t using (table_schema,table_name) where c.table_schema='public' and t.table_type='BASE TABLE'",
    ],
    text=True,
)
nullable = {}
for line in catalog.splitlines():
    table, column, value = line.split("|")
    if table != "_sqlx_migrations":
        nullable[table, column] = value == "YES"
mapped = {}
for p in Path("hub-api/src").rglob("repository/entity/*.rs"):
    source = p.read_text()
    table = re.search('table_name = "([^"]+)"', source)
    if 'schema_name = "portal"' in source:
        continue  # checked against its own schema below
    if not table or table[1] in ["balances", "entitlements"]:
        continue
    for field, ty in re.findall(r"pub (\w+): ([^,]+),", source):
        mapped[table[1], field] = ty.startswith("Option<")
assert mapped == nullable, mapped.items() ^ nullable.items()
print(
    "PASS PostgreSQL and SeaORM nullable flags match",
    len(mapped),
    "columns",
    len({t for t, c in mapped}),
    "tables",
)

portal = subprocess.check_output(
    docker
    + [
        "psql",
        "-U",
        "postgres",
        "-XAt",
        "-d",
        "hub",
        "-c",
        "SELECT c.table_name,c.column_name,c.is_nullable,t.table_type FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema,table_name) WHERE c.table_schema='portal'",
    ],
    text=True,
)
if portal:
    columns = {}
    for line in portal.splitlines():
        name, field, flag, kind = line.split("|")
        if name not in {"_sqlx_migrations", "currencies", "checkout_policy"}:
            columns[name, field] = None if kind == "VIEW" else flag == "YES"
    found = set()
    for src in ("hub-api/src/commerce", "portal-api/src"):
        for p in Path(src).rglob("repository/entity/*.rs"):
            source = p.read_text()
            table = re.search('table_name = "([^"]+)"', source)
            if not table:
                continue
            assert 'schema_name = "portal"' in source, p
            for field, ty in re.findall(r"pub (\w+): ([^,]+),", source):
                pair = table[1], field
                assert pair in columns and columns[pair] in {
                    None,
                    ty.startswith("Option<"),
                }, pair
                found.add(pair)
    assert found == set(columns), found ^ set(columns)
    print("PASS portal schema and projections", len(found), "columns")
