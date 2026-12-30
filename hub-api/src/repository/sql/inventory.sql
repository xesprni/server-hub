INSERT INTO instances(host,id,info)
SELECT $1, item->>'id', item FROM jsonb_array_elements($2::jsonb) AS item
ON CONFLICT (host,id) DO UPDATE SET
  info=EXCLUDED.info,
  rev=instances.rev+(instances.info->'source' IS DISTINCT FROM EXCLUDED.info->'source')::int,
  adopted=instances.adopted AND instances.info->'source' IS NOT DISTINCT FROM EXCLUDED.info->'source'
