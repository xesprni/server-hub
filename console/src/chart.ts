import type { Point } from "./models";

// A partially covered bucket keeps its logical time for lookup and labels.
// Only the drawn marker moves to the first observed interval.
export const plottedAt = (p: Point) => p.intervals?.[0]?.[0] ?? p.at;
export function highlightAt(points: Point[], cursor: number) {
  const p = sampleAt(points, cursor);
  return p?.value != null ? plottedAt(p) : cursor;
}
export function snapBucket(
  series: { points: Point[] }[],
  at: number,
  fallback: number,
) {
  let distance = Infinity;
  let key = fallback;
  for (const { points } of series) {
    const p = readingAt(points, at);
    if (!p || p.placeholder || !covers(p, at)) continue;
    const d = Math.abs(plottedAt(p) - at);
    if (d < distance) {
      key = p.at;
      distance = d;
    }
  }
  return key;
}

// Null values and missing intervals start new paths. A lone observation
// needs its own marker because a move-only SVG subpath is invisible.
export function geometry(
  points: Point[],
  from: number,
  to: number,
  scale?: number,
) {
  const peak = points.reduce((m, p) => Math.max(m, p.value ?? 0), 0);
  const max = scale || Math.max(peak, 1);
  const x = (at: number) =>
    to === from ? 300 : (600 * (at - from)) / (to - from);
  const y = (value: number) => 110 - (100 * value) / max;
  const dots: { x: number; y: number }[] = [];
  const segments: string[] = [];
  let segment = "";
  function finish() {
    if (!segment) return;
    segments.push(segment);
    segment = "";
  }
  const joins = (a?: Point, b?: Point) =>
    a?.value != null &&
    b?.value != null &&
    !a.partial &&
    !b.partial &&
    b.at - a.at <= 1.6 * (a.gap ?? 60);
  for (const [i, p] of points.entries()) {
    if (p.value == null) {
      finish();
      continue;
    }
    if (!joins(points[i - 1], p)) finish();
    const position = { x: x(plottedAt(p)), y: y(p.value) };
    if (!segment && !joins(p, points[i + 1])) dots.push(position);
    segment +=
      (segment ? "L" : "M") +
      position.x.toFixed(2) +
      "," +
      position.y.toFixed(2);
  }
  finish();
  return { peak, dots, path: segments.join(" "), x, y };
}

export function readingAt<T extends Point>(data: T[], at?: number) {
  if (at == null) {
    // A zoom may end within a synthetic gap. Keep real null observations.
    for (let i = data.length - 1; i >= 0; i--)
      if (!data[i].placeholder) return data[i];
    return;
  }
  let lo = 0,
    hi = data.length;
  while (lo < hi) {
    const m = (lo + hi) >>> 1;
    if (data[m].at <= at) lo = m + 1;
    else hi = m;
  }
  const value = data[lo - 1];
  return value && at - value.at < (value.gap ?? 60) ? value : undefined;
}

// A previous bucket can contain a pointer, but it cannot stand in for
// another series' observation. Only equal sample / bucket keys may link.
export function sampleAt<T extends Point>(
  points: T[],
  at?: number,
  observed?: number,
) {
  const p = readingAt(points, at);
  if (at == null) return p;
  if (!p || p.at !== at || (observed != null && !covers(p, observed))) return;
  return p;
}

function covers(p: Point, at: number) {
  return (
    at >= p.at &&
    at < p.at + (p.gap ?? 60) &&
    (!p.intervals?.length || p.intervals.some(([a, b]) => a <= at && at < b))
  );
}
