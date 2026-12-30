import type { Point } from "./models";
export function trace(series: Point[], source: string, range: string) {
  const service = source.startsWith("svc-"),
    max =
      source === "host" ? 100 : Math.max(1, ...series.map((r) => r.value || 0));
  const start = series[0]?.at || 0,
    width = Math.max(1, (series.at(-1)?.at || 0) - start);
  const deltas = series
    .slice(1)
    .map((r, i) => r.at - series[i].at)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const interval =
    range === "live" ? deltas[Math.floor((deltas.length - 1) / 2)] || 60 : 3600;
  const path = series
    .map((r, i) => {
      if (r.value == null) return "";
      const prev = series[i - 1];
      const connect =
        prev?.value != null && r.at - prev.at <= (prev.gap ?? interval) * 1.6;
      return (
        (connect ? "L" : "M") +
        [((r.at - start) * 600) / width, 110 - (r.value * 100) / max].join(",")
      );
    })
    .join(" ");
  const last = series.at(-1)?.value;
  const unit = [
    "host",
    "resource-memory",
    "resource-gpu",
    "resource-disk",
  ].includes(source)
    ? "%"
    : ["resource-rx", "resource-tx"].includes(source)
      ? " B/s"
      : source.startsWith("resource-")
        ? ""
        : " ms";
  const label =
    last == null
      ? "—"
      : service
        ? (last * 100).toFixed(1) + "% 可用"
        : last.toFixed(1) + unit;
  const dots = series.flatMap((p, i) => {
    if (p.value == null) return [];
    const prior = series[i - 1],
      next = series[i + 1];
    if (
      (prior?.value != null &&
        p.at - prior.at <= (prior.gap ?? interval) * 1.6) ||
      (next?.value != null && next.at - p.at <= (p.gap ?? interval) * 1.6)
    )
      return [];
    return [
      {
        x: series.length === 1 ? 300 : ((p.at - start) * 600) / width,
        y: 110 - (p.value * 100) / max,
      },
    ];
  });
  return { path, label, dots };
}
