-- 'seen' and successful transport writes are not proof of applied authorization.
ALTER TABLE nodes ADD COLUMN applied_ids bigint[];
ALTER TABLE nodes ADD COLUMN ack_at bigint;
ALTER TABLE nodes ADD COLUMN kernel_running boolean;
CREATE TABLE quota_events(
  subscription bigint NOT NULL REFERENCES subscriptions,
  period_start bigint NOT NULL,
  reset_report bigint NOT NULL,
  at bigint NOT NULL,
  used numeric NOT NULL,
  PRIMARY KEY(subscription,period_start,reset_report)
);
CREATE INDEX incidents_by_host_onset ON incidents(host,((data->>'at')::bigint));
