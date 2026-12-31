CREATE TABLE customers (
    id uuid PRIMARY KEY, email text UNIQUE NOT NULL CHECK(length(email)<=254),
    password_phc text NOT NULL CHECK(password_phc LIKE '$argon2id$%'),
    nickname text NOT NULL DEFAULT '', locale text NOT NULL, timezone text NOT NULL DEFAULT 'UTC',
    verified boolean NOT NULL DEFAULT false, frozen boolean NOT NULL DEFAULT false,
    revision bigint NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
    seed bytea, enrolled boolean NOT NULL DEFAULT false,
    pending_until timestamptz, last_step bigint NOT NULL DEFAULT -1,
    CHECK(NOT enrolled OR seed IS NOT NULL)
);
CREATE TABLE sessions (
    id uuid PRIMARY KEY, customer_id uuid NOT NULL REFERENCES customers,
    digest bytea UNIQUE NOT NULL, device text NOT NULL,
    last_seen timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
    revoked boolean NOT NULL DEFAULT false
);
CREATE INDEX active_sessions ON sessions(customer_id,last_seen DESC) WHERE NOT revoked;
CREATE TABLE challenges (
    customer_id uuid NOT NULL REFERENCES customers, purpose text NOT NULL CHECK(purpose IN ('verify','reset')),
    digest bytea NOT NULL, expires_at timestamptz NOT NULL, sent_at timestamptz NOT NULL,
    attempts integer NOT NULL DEFAULT 0, PRIMARY KEY(customer_id,purpose)
);
CREATE TABLE recovery_codes (
    customer_id uuid NOT NULL REFERENCES customers, digest bytea NOT NULL,
    PRIMARY KEY(customer_id,digest)
);
CREATE TABLE security_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid NOT NULL REFERENCES customers,
    action text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_by_customer ON security_events(customer_id,created_at DESC);
CREATE TABLE rate_limits (
    bucket bytea PRIMARY KEY, reset_at timestamptz NOT NULL, hits integer NOT NULL
);
CREATE INDEX limit_expiry ON rate_limits(reset_at);
-- Narrow projections. No passwords, seed, verification material, digest or token.
CREATE VIEW customer_directory AS
 SELECT id,email,nickname,verified,frozen,enrolled,locale,timezone,revision,created_at FROM customers;
CREATE VIEW session_control AS SELECT id,customer_id,revoked FROM sessions;
