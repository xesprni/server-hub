// Check independently of agent connectivity. Commit this marker with the outbox job.
export function renewal(cfg, at) {
  const { expires, lead } = cfg.rules?.renewal || {};
  if (
    !Number.isInteger(expires) ||
    expires <= 0 ||
    !Number.isInteger(lead) ||
    at < expires - lead * 86400
  )
    return null;
  const kind = at >= expires ? "expired" : "expiring";
  const stamp = expires + ":" + kind;
  if (cfg.reminded === stamp) return null;
  cfg.reminded = stamp;
  const r = { ...cfg.rules, ...cfg.rules?.targets?.renewal };
  return {
    host: cfg.host,
    id: crypto.randomUUID(),
    generation: cfg.generation,
    source: "renewal",
    at,
    expires,
    status: kind,
    priority: r.priority || "warning",
    recipient: r.recipient || "default",
    channels: r.channels || ["inbox"],
    muted: r.muteUntil > at,
  };
}
