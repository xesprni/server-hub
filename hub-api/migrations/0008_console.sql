ALTER TABLE roles ADD COLUMN menus text[] NOT NULL DEFAULT '{}';
ALTER TABLE incidents ADD COLUMN mail_attempts int NOT NULL DEFAULT 0;
ALTER TABLE incidents ADD COLUMN retry_at bigint NOT NULL DEFAULT 0;
CREATE TABLE monitor_settings(id boolean PRIMARY KEY DEFAULT true CHECK (id),settings jsonb NOT NULL);
