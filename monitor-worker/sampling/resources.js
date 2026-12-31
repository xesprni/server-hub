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
  const frames = (active.length * 86400) / step;
  const writes = frames * 4 + Math.max(0, Number(env.OTHER_DAILY_WRITES) || 0);
  const expectedSamples = active.reduce(
    (n, h) => n + 86400 / (h.rules?.idle || 60),
    0,
  );
  const checkpointWrites = expectedSamples + frames + 5760 + 288;
  const doLimit = Number(env.DO_WRITE_BUDGET || 100000);
  // A rich host frame can be substantially larger than the series model.
  // Sample the most recent in-memory checkpoint without querying D1.
  const encoder = new TextEncoder();
  const observed = active.reduce((total, h) => {
    const recent = Object.values(h.frames || {}).at(-1)?.values;
    return total + (recent ? encoder.encode(JSON.stringify(recent)).length : 0);
  }, 0);
  const estimatedBytes =
    Math.max(frames * 100 + records * 300, (observed * 86400) / step) *
    Number(env.RETENTION_DAYS || 30);
  const peak = Math.max(
    writes / Number(env.WRITE_BUDGET || 100000),
    checkpointWrites / doLimit,
    estimatedBytes / Number(env.STORAGE_BUDGET || 500000000),
  );
  const limit = Number(env.WRITE_BUDGET || 100000);
  const durationBudget = Number(env.DURATION_BUDGET || 13000);
  const upper = 86400 * 0.128;
  return {
    durationBudget,
    durationLevel:
      upper >= durationBudget
        ? "critical"
        : upper >= durationBudget * Number(env.WARN_RATIO || 0.8)
          ? "warning"
          : "normal",
    frames,
    streams,
    activeDurationUpperGbSeconds: upper,
    alarmRequests: 5760,
    cleanupAttempts: 288,
    estimatedRequests: expectedSamples + 5760,
    expectedSamples,
    checkpointWrites,
    doLimit,
    estimatedBytes,
    records,
    estimatedRollingWrites: writes,
    writeBudget: limit,
    level:
      peak >= 1
        ? "critical"
        : peak >= Number(env.WARN_RATIO || 0.8)
          ? "warning"
          : "normal",
    basis:
      "Per host frames plus compound index, expiry and optional reserve. DO checkpoints include alarms and cleanup. Add alert, session and live traffic separately. Estimates only.",
  };
}
