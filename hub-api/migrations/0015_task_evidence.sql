-- No plaintext payload is retained. Only local bindings, paths and expected versions.
ALTER TABLE tasks ADD COLUMN evidence jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN verifies bigint REFERENCES tasks(id);
CREATE UNIQUE INDEX one_task_inspection ON tasks(verifies)
 WHERE verifies IS NOT NULL AND state IN ('queued','sent');
CREATE INDEX service_fences ON tasks(host,service,id)
 WHERE release IS NULL AND state IN ('sent','unknown');
