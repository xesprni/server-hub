CREATE TABLE IF NOT EXISTS metric_5m(host TEXT,source TEXT,at INTEGER,n INTEGER,total REAL,peak REAL,bytes INTEGER,failed INTEGER,detail TEXT,PRIMARY KEY(host,source,at));
CREATE TABLE IF NOT EXISTS incidents(id TEXT PRIMARY KEY,host TEXT,at INTEGER,data TEXT,delivered INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS notification_deliveries(id TEXT,channel TEXT,attempts INTEGER,retry_at INTEGER,sent INTEGER,status INTEGER,PRIMARY KEY(id,channel));
CREATE INDEX IF NOT EXISTS incidents_host_time ON incidents(host,at);
CREATE INDEX IF NOT EXISTS incidents_pending ON incidents(delivered,at);

CREATE INDEX IF NOT EXISTS metric_time ON metric_5m(at,host,source);
CREATE INDEX IF NOT EXISTS incident_time ON incidents(at,id);
CREATE INDEX IF NOT EXISTS delivery_due ON notification_deliveries(retry_at) WHERE sent IS NULL;

-- Additive rollout. Old rowid metrics remain queryable until their own retention cutoff.
CREATE TABLE IF NOT EXISTS metric_frames(
 at INTEGER NOT NULL,host TEXT NOT NULL,generation INTEGER NOT NULL, payload TEXT NOT NULL,
 PRIMARY KEY(at,host,generation));
CREATE TABLE IF NOT EXISTS incident_feed(
 seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, host TEXT NOT NULL,
 generation INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS feed_host ON incident_feed(host,generation,seq);
