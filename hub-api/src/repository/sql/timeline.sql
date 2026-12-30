SELECT jsonb_build_object('at',h.t,'value',m.data->'avg','missing',m.data IS NULL,
 'coverage',coalesce(m.data->'coverage','0'::jsonb),'bytes',m.data->'bytes',
 'samples',m.data->'n','failed',m.data->'failed')
FROM generate_series($2::bigint,$3::bigint-3600,3600) h(t)
LEFT JOIN metric_1h m ON m.host=$1 AND m.hour=h.t AND m.source=$4 AND coalesce((m.data->>'generation')::bigint,0)=(SELECT generation FROM hosts WHERE id=$1) ORDER BY h.t
