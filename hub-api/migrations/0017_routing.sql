-- Snapshots are immutable. Each source activates a separately verified version.
CREATE TABLE routing_sources (
    id bigserial NOT NULL,
    name text NOT NULL,
    grp text NOT NULL,
    actor text NOT NULL,
    spec jsonb NOT NULL,
    revision bigint NOT NULL,
    draft boolean NOT NULL,
    deleted boolean NOT NULL,
    enabled boolean NOT NULL,
    active text NOT NULL,
    checked bigint NOT NULL,
    synced bigint NOT NULL,
    hours integer NOT NULL,
    running bigint NOT NULL,
    started bigint NOT NULL,
    error text NOT NULL,
    PRIMARY KEY (id),
    CHECK (hours IN (0,6,12,24))
);
CREATE TABLE routing_versions (
    sha text NOT NULL,
    tree text NOT NULL,
    created bigint NOT NULL,
    summary jsonb NOT NULL,
    PRIMARY KEY (sha),
    CHECK (length(sha)=64)
);
CREATE TABLE routing_files (
    sha text NOT NULL,
    path text NOT NULL,
    search text NOT NULL,
    payload text NOT NULL,
    digest text NOT NULL,
    client text NOT NULL,
    kind text NOT NULL,
    format text NOT NULL,
    reason text NOT NULL,
    entries integer NOT NULL,
    body text NOT NULL,
    PRIMARY KEY (sha, path),
    FOREIGN KEY (sha) REFERENCES routing_versions(sha) ON DELETE CASCADE
);
CREATE TABLE routing_history (
    id bigserial NOT NULL,
    source bigint NOT NULL,
    at bigint NOT NULL,
    actor text NOT NULL,
    status text NOT NULL,
    sha text NOT NULL,
    prior text NOT NULL,
    details jsonb NOT NULL,
    PRIMARY KEY (id)
);
CREATE TABLE routing_plans (
    id bigserial NOT NULL,
    grp text NOT NULL,
    name text NOT NULL,
    enabled boolean NOT NULL,
    revision bigint NOT NULL,
    spec jsonb NOT NULL,
    PRIMARY KEY (id),
    UNIQUE(grp,name)
);
CREATE TABLE routing_links (
    id bigserial NOT NULL,
    plan bigint NOT NULL,
    owner text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    subscription bigint,
    path text NOT NULL,
    digest text NOT NULL,
    enabled boolean NOT NULL,
    expires bigint NOT NULL,
    revision bigint NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY (plan) REFERENCES routing_plans(id),
    FOREIGN KEY (subscription) REFERENCES subscriptions(id),
    UNIQUE(digest),
    CHECK (kind IN ('rules','merged') AND (kind='merged')=(subscription IS NOT NULL))
);

CREATE INDEX routing_digest ON routing_files(sha,digest);
CREATE INDEX routing_plan_links ON routing_links(plan);
CREATE INDEX routing_runs ON routing_history(source,id);
CREATE UNIQUE INDEX routing_source_name ON routing_sources(grp,name) WHERE NOT deleted AND NOT draft;
