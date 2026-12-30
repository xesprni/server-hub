// Extra series are opt-in. CPU remains the primary host sample.
export const resource = (s) => s === "host" || s.startsWith("resource-");
export function enrich(samples, rules) {
  const host = samples.find((s) => s.source === "host");
  if (!host || !host.detail || !Array.isArray(rules.resources)) return samples;
  const d = host.detail;
  const maxDisk = Array.isArray(d.disk)
    ? d.disk.filter((x) => x?.size > 0).map((x) => 100 * (1 - x.free / x.size))
    : [];
  const values = {
    memory: d.memory > 0 ? (100 * d.ram) / d.memory : null,
    gpu: d.system?.gpu,
    rx: d.rx,
    tx: d.tx,
    load: d.load,
    disk: maxDisk.length ? Math.max(...maxDisk) : null,
    connections: d.system?.connections,
    processes: d.system?.processes,
  };
  const more = [];
  for (const k of new Set(rules.resources)) {
    const value = values[k],
      source = "resource-" + k;
    if (
      Number.isFinite(value) &&
      value >= 0 &&
      !samples.some((s) => s.source === source)
    )
      more.push({ source, value });
  }
  return [...samples, ...more].slice(0, 48);
}
export function estimate(active, step, env) {
  const streams = active.reduce(
    (n, h) =>
      n +
      new Set([
        "host",
        ...(h.probes || []),
        ...(h.sources || []),
        ...(h.rules?.resources || []).map((k) => "resource-" + k),
      ]).size,
    0,
  );
  const records = (streams * 86400) / step;
  // Row, composite primary index and time index, for both insert and expiry.
  const writes = records * 6 + Math.max(0, Number(env.OTHER_DAILY_WRITES) || 0);
  const limit = Number(env.WRITE_BUDGET || 100000);
  return {
    streams,
    records,
    estimatedRollingWrites: writes,
    writeBudget: limit,
    level:
      writes >= limit
        ? "critical"
        : writes / limit >= Number(env.WARN_RATIO || 0.8)
          ? "warning"
          : "normal",
    basis:
      "Observed, assigned and configured streams; two indexes, insert and expiry; optional reserve for other writes. Estimate only.",
  };
}
