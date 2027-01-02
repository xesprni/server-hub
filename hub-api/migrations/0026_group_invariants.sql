-- Membership and delivery consume the same non-revoked roster. Keep negative
-- overrides in the base table so a future re-enrolment cannot undo an exclusion.
CREATE OR REPLACE VIEW public.node_group_roster WITH (security_barrier=true) AS
 SELECT m.group_id,m.node_id
 FROM public.node_group_members m JOIN public.nodes n ON n.id=m.node_id
 WHERE m.included AND NOT n.revoked
 UNION ALL
 SELECT g.id,n.id FROM public.node_groups g CROSS JOIN public.nodes n
 WHERE NOT n.revoked AND g.match_mode IN ('rule','hybrid')
 AND (cardinality(g.regions)=0 OR n.region_code=ANY(g.regions))
 AND strpos(lower(n.name),lower(g.keyword))>0
 AND NOT EXISTS(SELECT FROM public.node_group_members m WHERE m.group_id=g.id AND m.node_id=n.id);
REVOKE ALL ON public.node_group_roster FROM PUBLIC;

ALTER TABLE public.node_groups
 ADD CONSTRAINT node_groups_slug_format CHECK (slug COLLATE "C" ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$'),
 ADD CONSTRAINT node_groups_color_format CHECK (color COLLATE "C" ~ '^#[a-fA-F0-9]{6}$'),
 ADD CONSTRAINT node_groups_revision_positive CHECK (revision >= 1);

-- A draft/profile is owned by its parent. Published history and active
-- associations prevent removal of a referenced plan or signed link.
ALTER TABLE public.subscription_profiles
 DROP CONSTRAINT subscription_profiles_subscription_id_fkey,
 DROP CONSTRAINT subscription_profiles_routing_plan_id_fkey,
 DROP CONSTRAINT subscription_profiles_routing_link_id_fkey,
 ADD FOREIGN KEY (subscription_id) REFERENCES public.subscriptions(id) ON DELETE CASCADE,
 ADD FOREIGN KEY (routing_plan_id) REFERENCES public.routing_plans(id) ON DELETE RESTRICT,
 ADD FOREIGN KEY (routing_link_id) REFERENCES public.routing_links(id) ON DELETE RESTRICT,
 ADD CHECK (revision >= 1);
ALTER TABLE public.routing_drafts
 DROP CONSTRAINT routing_drafts_plan_fkey,
 ADD FOREIGN KEY (plan) REFERENCES public.routing_plans(id) ON DELETE CASCADE,
 ADD CHECK (revision >= 1);
ALTER TABLE public.routing_revisions
 DROP CONSTRAINT routing_revisions_plan_fkey,
 ADD FOREIGN KEY (plan) REFERENCES public.routing_plans(id) ON DELETE RESTRICT,
 ADD CHECK (revision >= 1);
DELETE FROM public.routing_drafts d USING public.routing_plans p
 WHERE p.id=d.plan AND p.grp='';

-- One row per pair, shared by all operators and Hub processes. It contains
-- no credential material and is never used as evidence of a successful sync.
CREATE TABLE public.subscription_resyncs(
 subscription_id bigint REFERENCES public.subscriptions(id) ON DELETE CASCADE,
 node_id bigint REFERENCES public.nodes(id) ON DELETE CASCADE,
 requested_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(subscription_id,node_id)
);
REVOKE ALL ON public.subscription_resyncs FROM PUBLIC;
