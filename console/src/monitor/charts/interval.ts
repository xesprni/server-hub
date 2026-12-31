import type { Observation } from "../api";
import type { PlotPoint } from "../../telemetry";

const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const ranges = (v: unknown): [number, number][] | undefined =>
  Array.isArray(v)
    ? v.filter(
        (r) =>
          Array.isArray(r) && r.length === 2 && r.every(finite) && r[1] > r[0],
      )
    : undefined;
export function intervalPoint(
  s: Observation,
  metric: string,
  value: number | null,
  width: number,
  live: boolean,
): PlotPoint {
  const d = s.detail ?? {};
  const point: PlotPoint = {
    at: s.at,
    value,
    gap: live ? width : finite(d.window) && d.window > 0 ? d.window : width,
  };
  const probe = metric === "latency" || metric === "loss";
  if (probe && d.loss === 1) point.outage = true;
  if (live) return point;
  const gauge = (d.gauges as Record<string, unknown> | undefined)?.[metric];
  if (
    Array.isArray(gauge) &&
    gauge.length === 4 &&
    gauge.every(finite) &&
    gauge[1] > 0
  ) {
    point.value = gauge[0] / gauge[1];
    point.weight = gauge[1];
    point.min = gauge[2];
    point.peak = gauge[3];
  } else if (metric === "loss") {
    if (finite(d.maxLoss)) point.peak = d.maxLoss * 100;
    if (finite(d.attempts) && d.attempts > 0) point.weight = d.attempts;
  } else if (["cpu", "latency", "service"].includes(metric)) {
    const factor = metric === "service" ? 100 : 1;
    if (finite(d.peak)) point.peak = d.peak * factor;
    if (finite(d.minimum)) point.min = d.minimum * factor;
    if (finite(d.valid) && d.valid > 0) point.weight = d.valid;
  }
  if (finite(d.coverage)) point.coverage = d.coverage;
  if (probe && finite(d.outageWindows)) point.outageCount = d.outageWindows;
  point.legacy = d.legacy === true || d.unweighted === true;
  point.intervals = ranges(d.intervals);
  if (probe) point.outages = ranges(d.outages);
  point.partial =
    (point.coverage != null && point.coverage < 1) ||
    !!point.outages?.length ||
    d.unknownIntervals === true;
  return point;
}
