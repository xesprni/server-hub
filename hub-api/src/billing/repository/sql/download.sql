SELECT b.credential,b.up,b.down,b.quota,b.expires,
 jsonb_agg(jsonb_build_object('id',n.id,'name',n.name,'address',n.address,'port',n.port)
           ORDER BY n.id) AS nodes
FROM balances b JOIN nodes n ON n.id=ANY(b.nodes) OR n.grp=ANY(b.groups)
WHERE b.token=$1 AND b.active AND n.enabled AND NOT n.revoked AND n.ready AND ($2::text IS NULL OR n.grp=$2)
GROUP BY b.id,b.credential,b.up,b.down,b.quota,b.expires
