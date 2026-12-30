CREATE TABLE command_keys(
 actor text NOT NULL REFERENCES principals, operation text NOT NULL,
 key_hash text NOT NULL, body_hash text NOT NULL, grant_hash text NOT NULL,
 result jsonb NOT NULL, expires bigint NOT NULL, PRIMARY KEY(actor,operation,key_hash)
);
CREATE INDEX command_expiry ON command_keys(expires);
