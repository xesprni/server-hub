ALTER TABLE nodes ADD COLUMN release_floor bigint NOT NULL DEFAULT 0;
UPDATE nodes SET release_floor = (SELECT coalesce(max(id), 0) FROM releases) WHERE NOT ready;
