// Compact sufficient statistics, independent of arbitrary agent detail.
// Tuple order is sum, count, minimum, maximum, shared with the archive.
export function observe(frame, detail) {
  const gauges = (frame.gauges ??= {});
  const add = (key, v) => {
    if (!Number.isFinite(v)) return;
    const [total, n, min, max] = gauges[key] ?? [0, 0, v, v];
    if (Number.isFinite(total + v))
      gauges[key] = [total + v, n + 1, Math.min(min, v), Math.max(max, v)];
  };
  const ratio = (k, v, t) => {
    if (Number.isFinite(v) && Number.isFinite(t) && t > 0 && v >= 0 && v <= t)
      add(k, (100 * v) / t);
  };
  ratio("memory", detail.ram, detail.memory);
  ratio("swap", detail.swap, detail.swapTotal);
  const disks = Array.isArray(detail.disk)
    ? detail.disk.filter(
        (d) =>
          Number.isFinite(d?.size) &&
          d.size > 0 &&
          Number.isFinite(d.free) &&
          d.free >= 0 &&
          d.free <= d.size,
      )
    : [];
  if (disks.length)
    add("disk", Math.max(...disks.map((d) => 100 * (1 - d.free / d.size))));
  for (const k of ["rx", "tx", "load"]) add(k, detail[k]);
  for (const k of [
    "gpu",
    "gpu_temperature",
    "vram_bytes",
    "processes",
    "connections",
  ])
    add(k, detail.system?.[k]);
}

// Keep only bounded numeric counter state, never the untrusted device objects.
export function ioRates(cfg, frame, disks, at) {
  if (!Array.isArray(disks) || !disks.length || disks.length > 32) return;
  const previous = cfg.counters;
  const values = disks.map((d) =>
    [d?.size, d?.read, d?.written].map((v) =>
      Number.isSafeInteger(v) && v >= 0 ? v : null,
    ),
  );
  cfg.counters = { at, values };
  if (
    !previous ||
    previous.at >= at ||
    at - previous.at > Math.max(cfg.rules?.idle ?? 60, frame.step) * 1.6 ||
    previous.values.length !== values.length
  )
    return;
  for (const [k, i] of [
    ["read", 1],
    ["written", 2],
  ]) {
    if (
      !values.every(
        ([size, ...v], j) =>
          size != null &&
          previous.values[j][0] === size &&
          v[i - 1] != null &&
          previous.values[j][i] != null &&
          v[i - 1] >= previous.values[j][i],
      )
    )
      continue;
    const rate =
      values.reduce((sum, v, j) => sum + v[i] - previous.values[j][i], 0) /
      (at - previous.at);
    const [total, n, min, max] = frame.gauges[k] ?? [0, 0, rate, rate];
    frame.gauges[k] = [
      total + rate,
      n + 1,
      Math.min(min, rate),
      Math.max(max, rate),
    ];
  }
}
