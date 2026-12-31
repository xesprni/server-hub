-- Keep row filters ahead of non-leakproof caller predicates, preserving grants.
ALTER VIEW portal.live_site SET (security_barrier=true);
ALTER VIEW portal.live_catalog SET (security_barrier=true);
COMMENT ON COLUMN portal.publications.rollback_from IS 'Historical target revision restored by this publication';
ALTER TABLE portal.operations ADD COLUMN details jsonb NOT NULL DEFAULT '{}';
