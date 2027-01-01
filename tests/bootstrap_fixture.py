"""Generate isolated test settings and SQLx-compatible early release histories."""

import hashlib
from pathlib import Path


def settings(env, portal=False):
    return {
        "PATH": env["PATH"],
        "DATABASE_URL": env["PORTAL_URL" if portal else "DATABASE_URL"],
        "BOOTSTRAP_DATABASE_URL": env["LAB_OWNER_URL"],
        "DB_APP_KEY": env["APP_KEY"],
        **{
            key: env[key]
            for key in ("PORTAL_APP_KEY", "SETTLEMENT_KEY", "HOOK_KEY", "FULFILL_KEY", "BOOTSTRAP_KEY")
        },
    }


def migrations(app):
    for path in sorted(Path(app + "-api/migrations").glob("*.sql")):
        version, text = path.stem.split("_", 1)
        yield int(version), text.replace("_", " "), path.read_bytes()


def histories_one(sql, app, schema):
    rows = sql(f"""SELECT version,encode(checksum,'hex'),success,description,installed_on,execution_time
        FROM {schema}._sqlx_migrations ORDER BY version""").splitlines()
    expected = list(migrations(app))
    assert len(rows) <= len(expected)
    for row, (version, name, data) in zip(rows, expected):
        assert row.split("|")[:4] == [str(version), hashlib.sha384(data).hexdigest(), "t", name]
    return rows


def histories(sql):
    return {
        schema: histories_one(sql, app, schema)
        for app, schema in [("hub", "public"), ("portal", "portal")]
    }


def early(sql, app, count, owner):
    schema = "public" if app == "hub" else "portal"
    files = list(migrations(app))[:count]
    assert len(files) == count
    sql(f"""BEGIN; SET LOCAL ROLE {owner}; SET LOCAL search_path={schema};
        CREATE TABLE _sqlx_migrations (
            version bigint PRIMARY KEY, description text NOT NULL,
            installed_on timestamptz NOT NULL DEFAULT now(), success boolean NOT NULL,
            checksum bytea NOT NULL, execution_time bigint NOT NULL);
        COMMIT;""")
    for version, name, data in files:
        digest = hashlib.sha384(data).hexdigest()
        sql(f"""BEGIN; SET LOCAL ROLE {owner}; SET LOCAL search_path={schema};
            {data.decode()}
            INSERT INTO _sqlx_migrations(version, description, success, checksum, execution_time)
            VALUES ({version},'{name}',true,decode('{digest}','hex'),42);
            COMMIT;""")
