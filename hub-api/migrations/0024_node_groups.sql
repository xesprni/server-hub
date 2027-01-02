-- grp remains a security boundary. A node group is never an RBAC grant.
ALTER TABLE nodes ADD COLUMN region_code text NOT NULL DEFAULT 'Other';
UPDATE nodes SET region_code=coalesce(upper((regexp_match(name,
 '(?:^|[^a-z])(hk|tw|jp|sg|kr|us|de|fr|uk|au|ca|nl|gb)(?:[^a-z]|$)','i'))[1]),'Other');
CREATE TABLE node_groups (
 id bigserial PRIMARY KEY, slug text UNIQUE NOT NULL, name text NOT NULL,
 description text NOT NULL DEFAULT '', color text NOT NULL DEFAULT '#3b5bdb',
 match_mode text NOT NULL DEFAULT 'explicit' CHECK(match_mode IN ('explicit','rule','hybrid')),
 regions text[] NOT NULL DEFAULT '{}', keyword text NOT NULL DEFAULT '',
 revision bigint NOT NULL DEFAULT 1
);
CREATE TABLE node_group_members (
 group_id bigint REFERENCES node_groups ON DELETE CASCADE,
 node_id bigint REFERENCES nodes ON DELETE CASCADE, included boolean NOT NULL,
 PRIMARY KEY(group_id,node_id)
);
CREATE INDEX by_node ON node_group_members(node_id,group_id);
INSERT INTO node_groups(slug,name) SELECT DISTINCT grp,grp FROM nodes ORDER BY grp;
INSERT INTO node_group_members SELECT g.id,n.id,true FROM nodes n JOIN node_groups g ON g.slug=n.grp;
-- Negative overrides permit removing an individual dynamic match. Re-evaluate
-- rules on every read so permissions, downloads and counts share one source.
CREATE VIEW node_group_roster AS
 SELECT group_id,node_id FROM node_group_members WHERE included
 UNION ALL
 SELECT g.id,n.id FROM node_groups g CROSS JOIN nodes n
 WHERE g.match_mode IN ('rule','hybrid')
 AND (cardinality(g.regions)=0 OR n.region_code=ANY(g.regions))
 AND strpos(lower(n.name),lower(g.keyword))>0
 AND NOT EXISTS(SELECT FROM node_group_members m WHERE m.group_id=g.id AND m.node_id=n.id);
CREATE TABLE subscription_profiles (
 subscription_id bigint PRIMARY KEY REFERENCES subscriptions,
 display_name text NOT NULL, remark text NOT NULL DEFAULT '', customer_id uuid,
 node_group_ids bigint[] NOT NULL DEFAULT '{}', excluded_node_ids bigint[] NOT NULL DEFAULT '{}',
 routing_plan_id bigint REFERENCES routing_plans, routing_link_id bigint REFERENCES routing_links,
 revision bigint NOT NULL DEFAULT 1, deleted boolean NOT NULL DEFAULT false
);
CREATE INDEX subscription_node_groups ON subscription_profiles USING gin(node_group_ids);
CREATE TABLE routing_drafts (
 plan bigint PRIMARY KEY REFERENCES routing_plans, revision bigint NOT NULL,
 body jsonb NOT NULL, editor text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE routing_revisions (
 plan bigint REFERENCES routing_plans, revision bigint NOT NULL, body jsonb NOT NULL,
 editor text NOT NULL, published_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(plan,revision)
);
-- The billing projection is shared by usage, panels, grants and downloads.
-- Keep the original explicit grants separate from the expanded node set.
CREATE OR REPLACE VIEW billing_window WITH (security_barrier=true) AS
WITH clock AS MATERIALIZED (SELECT floor(extract(epoch from statement_timestamp()))::bigint AS t)
SELECT s.id,s.name,s.token,s.credential,s.enabled,s.expires,s.quota,s.period,s.since,
 CASE WHEN sp.subscription_id IS NULL THEN s.nodes ELSE ARRAY(
 SELECT DISTINCT id FROM (
   SELECT unnest(s.nodes) AS id UNION ALL SELECT node_id FROM node_group_roster WHERE group_id=ANY(sp.node_group_ids)
 ) members WHERE NOT id=ANY(sp.excluded_node_ids) ORDER BY id) END AS nodes,s.groups,s.changed,
least(coalesce(u.up,0),9223372036854775807)::bigint AS up,least(coalesce(u.down,0),9223372036854775807)::bigint AS down,
s.enabled AND (s.expires=0 OR s.expires>clock.t) AND
(s.quota=0 OR coalesce(u.up,0)+coalesce(u.down,0)<s.quota) AS active
FROM subscriptions s LEFT JOIN subscription_profiles sp ON sp.subscription_id=s.id CROSS JOIN clock
CROSS JOIN LATERAL (SELECT CASE WHEN s.period=0 THEN s.since ELSE s.since+((clock.t-s.since)/s.period)*s.period END AS first) w
LEFT JOIN LATERAL (
 SELECT sum(up) up,sum(down) down FROM usage JOIN reports ON reports.id=usage.report
 WHERE subscription=s.id AND report>s.reset_report AND coalesce(billed_at,at)>=w.first
 AND (s.period=0 OR coalesce(billed_at,at)::numeric<w.first::numeric+s.period)
) u ON true;
