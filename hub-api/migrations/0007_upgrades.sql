CREATE TABLE upgrades(id bigserial PRIMARY KEY,actor text REFERENCES principals,hosts text[] NOT NULL,
version text NOT NULL,digest text NOT NULL,step int NOT NULL DEFAULT 0,task bigint UNIQUE REFERENCES tasks,
state text NOT NULL DEFAULT 'running',results jsonb NOT NULL DEFAULT '[]');
