SELECT to_jsonb(t) FROM (
 SELECT subscription,node,sum(up) AS up,sum(down) AS down,sum(up::numeric+down) AS total,
 count(*) AS reports,count(*) FILTER (WHERE event IS NULL) AS unkeyed
 FROM usage JOIN reports ON reports.id=report WHERE
 ($1::bigint IS NULL OR subscription=$1) AND ($2::bigint IS NULL OR node=$2)
 AND (subscription,node)>($5,$6) AND at>=$3 AND at<$4 GROUP BY subscription,node ORDER BY subscription,node LIMIT 1000
) t
