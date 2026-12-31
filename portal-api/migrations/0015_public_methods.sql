-- Publish only the enabled method codes, never merchant or channel settings.
CREATE VIEW live_methods WITH (security_barrier=true) AS
 SELECT kind,environment FROM payment_channels WHERE current_version AND enabled;
