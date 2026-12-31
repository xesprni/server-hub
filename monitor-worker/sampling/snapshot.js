// Part of the authenticated host checkpoint. A new identity starts with no readings.
const number = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
const day = 86400;
export function startOfCycle(now, reset) {
  const d = new Date(now * 1000);
  const date = (offset) => {
    const m = d.getUTCMonth() + offset,
      y = d.getUTCFullYear();
    const end = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return Date.UTC(y, m, Math.min(reset, end)) / 1000;
  };
  return now < date(0) ? date(-1) : date(0);
}
export function remember(cfg, samples, at) {
  const host = samples.find((s) => s.source === "host");
  const latest = (cfg.latest ??= {});
  if (host) {
    const d = host.detail ?? {};
    const disks = Array.isArray(d.disk)
      ? d.disk.filter(
          (x) => x?.size > 0 && number(x.free) != null && x.free <= x.size,
        )
      : [];
    latest.host = {
      at,
      cpu: number(host.value),
      memory:
        d.memory > 0 && number(d.ram) != null
          ? number((100 * d.ram) / d.memory)
          : null,
      disk: disks.length
        ? Math.max(...disks.map((x) => 100 * (1 - x.free / x.size)))
        : null,
      uptime: number(d.uptime),
      rx: number(d.rx),
      tx: number(d.tx),
    };
    if (Number.isSafeInteger(host.bytes) && host.bytes >= 0) {
      const days = (cfg.days ??= {});
      const key = Math.floor(at / day);
      days[key] = (days[key] || 0) + host.bytes;
      for (const k of Object.keys(days))
        if (Number(k) < key - 32) delete days[k];
    }
  }
  // Do not retain arbitrary sample detail, or removed targets.
  const before = new Map((latest.lines || []).map((x) => [x.source, x]));
  latest.lines = (cfg.probes || []).map((source) => {
    const s = samples.find((p) => p.source === source);
    if (!s) return before.get(source) ?? { source };
    return {
      source,
      at,
      ms: number(s.value),
      loss: number(s.detail?.loss),
      ok: s.ok !== false,
      carrier:
        typeof s.detail?.carrier === "string"
          ? s.detail.carrier.slice(0, 32)
          : undefined,
    };
  });
}
export function snapshot(cfg, now) {
  const { host, lines } = cfg.latest || {};
  const {
    reset = 1,
    limit = 0,
    adjust = 0,
    asOf = 0,
  } = cfg.rules?.traffic || {};
  const start = startOfCycle(now, reset);
  const days = Object.entries(cfg.days || {}).filter(
    ([k]) => +k * day >= start && +k * day <= now,
  );
  const offset = asOf >= start && asOf <= now ? adjust : 0;
  const bytes =
    days.length || offset
      ? Math.max(
          0,
          days.reduce((n, [, v]) => n + v, offset),
        )
      : null;
  const offline = cfg.rules?.offline || 180;
  return {
    ...host,
    online: host ? now - host.at <= offline : null,
    traffic: { start, reset, bytes, limit, adjust: offset, days: days.length },
    lines: (cfg.probes || []).map((source) => {
      const line = lines?.find((s) => s.source === source);
      return line?.at && now - line.at <= offline ? line : { source };
    }),
    alerts: Object.entries(cfg.failures || {})
      .filter(([, f]) => f?.active)
      .map(([k]) => k),
  };
}
