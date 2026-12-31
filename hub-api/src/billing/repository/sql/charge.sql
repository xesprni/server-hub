-- Caller holds a shared identity lock. An existing event never waits for a billing row.
-- Acquire all subscriptions in order *before* allocating the report sequence.
WITH prior AS MATERIALIZED (
  SELECT id,digest FROM reports WHERE node=$1 AND event=$2
), locked AS MATERIALIZED (
  SELECT id,nodes,groups,quota FROM subscriptions
  WHERE id=ANY($3::bigint[]) AND NOT EXISTS(SELECT FROM prior)
  ORDER BY id FOR UPDATE
), checks AS MATERIALIZED (
  SELECT count(*)=cardinality($3::bigint[]) AND bool_and($1=ANY(nodes) OR $4=ANY(groups)) AS permitted,
         coalesce(array_agg(id) FILTER(WHERE quota>0),'{}') AS metered,
         floor(extract(epoch FROM clock_timestamp()))::bigint AS clock
  FROM locked
), inserted AS (
  INSERT INTO reports(node,event,at,received,billed_at,digest)
  SELECT $1,$2,coalesce($5,clock),clock,
         clock,$6
  FROM checks WHERE permitted AND ($5 IS NULL OR $5 BETWEEN 0 AND clock+30)
  ON CONFLICT(node,event) DO NOTHING
  RETURNING id
)
SELECT (SELECT id FROM prior) AS prior,(SELECT digest FROM prior) AS digest,
       (SELECT id FROM inserted) AS fresh,clock,metered,permitted FROM checks
