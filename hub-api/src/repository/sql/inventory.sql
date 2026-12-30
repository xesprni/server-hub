WITH gone AS (
 UPDATE instances i SET info=i.info || '{"status":"disappeared","ready":false}'::jsonb,
 adopted=false,rev=rev+1
 WHERE host=$1 AND coalesce(i.info->>'status','')<>'disappeared'
 AND ($3::jsonb->>coalesce(i.info->>'runtime',i.info->>'source')='ready'
      OR ($3::jsonb->>'local'='ready' AND i.info->>'runtime'='local'))
 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements($2::jsonb) AS x WHERE x->>'id'=i.id)
)
INSERT INTO instances(host,id,info)
SELECT $1, item->>'id', item FROM jsonb_array_elements($2::jsonb) AS item
ON CONFLICT (host,id) DO UPDATE SET
  info=EXCLUDED.info,
  rev=instances.rev+(instances.info->'source' IS DISTINCT FROM EXCLUDED.info->'source')::int,
  adopted=instances.adopted AND instances.info->'source' IS NOT DISTINCT FROM EXCLUDED.info->'source'
