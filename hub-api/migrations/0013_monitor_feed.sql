-- Preserve legacy identities at generation zero. Re-enrolling a revoked host starts a new epoch.
ALTER TABLE hosts ADD COLUMN generation bigint NOT NULL DEFAULT 0,
 ADD COLUMN incident_cursor bigint NOT NULL DEFAULT 0;
UPDATE hosts SET monitor_rev=monitor_rev+1;
CREATE INDEX incident_replay ON incidents(host,id);
