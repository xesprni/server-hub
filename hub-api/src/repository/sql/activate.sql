UPDATE nodes n SET seen=$1, ready=ready OR EXISTS (
 SELECT 1 FROM releases r WHERE state='success' AND r.id>n.release_floor
 AND r.plan->'settings'->>'service'=n.service AND r.plan->'settings'->'hosts' ? n.host
 AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.plan->'targets') t
   WHERE t->>'host'=n.host AND t->'nodes' ? n.name)
) WHERE n.id=ANY($2::bigint[])
