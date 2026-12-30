-- No two operations for the same release may be active simultaneously.
CREATE UNIQUE INDEX one_active_release_task ON tasks(release) WHERE release IS NOT NULL AND state IN ('queued','sent');
CREATE INDEX release_task_order ON tasks(release,id DESC) WHERE release IS NOT NULL;
CREATE INDEX release_deadlines ON tasks(deadline) WHERE release IS NOT NULL AND state IN ('queued','sent');
CREATE INDEX task_guard ON tasks(host,service,state);
