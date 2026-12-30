-- Independent transport health uses the existing Agent control channel and inbox.
ALTER TABLE hosts ADD COLUMN monitor_unreachable boolean NOT NULL DEFAULT false;
