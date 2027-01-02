SELECT jsonb_build_object(
 'id',b.id, 'name',b.name, 'enabled',b.enabled, 'expires',b.expires,
 'quota',b.quota, 'period',b.period, 'since',b.since, 'nodes',b.nodes, 'groups',b.groups,
 'changed',b.changed, 'active',b.active, 'over_quota',b.quota>0 AND b.up::numeric+b.down>=b.quota,
 'pending',ARRAY(
   SELECT n.id FROM nodes n
   WHERE (n.id=ANY(b.nodes) OR n.grp=ANY(b.groups) OR b.id=ANY(n.applied_ids))
     AND (n.ack_at IS NULL OR n.ack_at<$2 OR n.ack_at<b.changed OR
       (b.id=ANY(n.applied_ids) AND (n.kernel_running IS NOT TRUE OR
          n.credential_proofs->>b.id::text IS DISTINCT FROM
          encode(sha256(convert_to('hub-applied:'||b.id||':'||b.credential,'UTF8')),'hex'))) OR
       (b.id=ANY(n.applied_ids)) IS DISTINCT FROM
       (b.active AND NOT n.revoked AND n.enabled AND n.ready AND (n.id=ANY(b.nodes) OR n.grp=ANY(b.groups))))
   ORDER BY n.id))
 || CASE WHEN $3 THEN jsonb_build_object('up',b.up,'down',b.down) ELSE '{}'::jsonb END
FROM balances b WHERE ($1::bigint IS NULL OR b.id=$1) AND b.id<$4
 AND NOT EXISTS(SELECT FROM subscription_profiles p WHERE p.subscription_id=b.id AND p.deleted)
 ORDER BY id DESC LIMIT 500
