"""Check every mapped table column against the isolated PostgreSQL catalog."""

import subprocess
import re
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
for p in (Path("hub-api/src/repository/entity")).glob("*.rs"):
    source = p.read_text()
    table = re.search('table_name = "([^"]+)"', source)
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
