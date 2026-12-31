-- Isolated credentials are never accepted as console principals or sessions.
CREATE TABLE display_grants (
    name text PRIMARY KEY,
    digest text NOT NULL UNIQUE,
    groups text[] NOT NULL CHECK (cardinality(groups) BETWEEN 1 AND 100),
    expires bigint NOT NULL
);
