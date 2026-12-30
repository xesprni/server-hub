CREATE TABLE file_transfers(
 id text PRIMARY KEY,actor text REFERENCES principals NOT NULL,host text NOT NULL,service text NOT NULL,
 path text NOT NULL,mode text NOT NULL CHECK(mode IN ('read','write')),rev bigint NOT NULL,instance_rev bigint NOT NULL,
 size bigint NOT NULL,version text NOT NULL,digest text NOT NULL,expires bigint NOT NULL,state text NOT NULL,
 FOREIGN KEY(host,service) REFERENCES instances
);
CREATE TABLE transfer_steps(
 transfer text REFERENCES file_transfers ON DELETE CASCADE, part bigint NOT NULL,
 task bigint NOT NULL UNIQUE REFERENCES tasks, digest text NOT NULL,
 PRIMARY KEY(transfer,part)
);
CREATE INDEX file_transfers_host ON file_transfers(host,expires);
