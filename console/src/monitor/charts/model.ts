import type { PlotPoint } from "../../telemetry";
export function withGaps(points: PlotPoint[]) {
  const result: PlotPoint[] = [];
  for (const p of points) {
    const prev = result.at(-1);
    if (prev && prev.gap && p.at - prev.at > prev.gap * 1.6) {
      // Represent an entire missing interval with one null, regardless of its duration.
      const at = prev.at + prev.gap;
      result.push({ at, gap: p.at - at, value: null, placeholder: true });
    }
    result.push(p);
  }
  return result;
}
export function stats(points: PlotPoint[]) {
  const vals = points
    .flatMap((p) => (p.value == null ? [] : [p.value]))
    .sort((a, b) => a - b);
  const n = vals.length;
  let total = 0,
    count = 0,
    peak = -Infinity,
    low = Infinity;
  for (const p of points) {
    if (p.value != null) {
      total += p.value * (p.weight ?? 1);
      count += p.weight ?? 1;
    }
    peak = Math.max(peak, p.peak ?? p.value ?? -Infinity);
    low = Math.min(low, p.min ?? p.value ?? Infinity);
  }
  return {
    min: Number.isFinite(low) ? low : null,
    peak: Number.isFinite(peak) ? peak : null,
    p95: vals[Math.ceil(0.95 * n) - 1] ?? null,
    mean: count ? total / count : null,
  };
}
export function ceiling(value: number, previous = 0) {
  if (value <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(value / 2));
  const next =
    ([1, 2, 2.5, 5, 10].find((n) => n * step * 2 >= value) ?? 10) * step * 2;
  // A peak leaving the rolling window should not halve the scale just
  // before another sample crosses the same tick. Always grow immediately.
  return previous > next && previous <= next * 2 && value > next * 0.9
    ? previous
    : next;
}
export const timeLabel = (at: number, span: number, wide = false) => {
  const d = new Date(at * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  const time = two(d.getHours()) + ":" + two(d.getMinutes());
  const date = two(d.getMonth() + 1) + "/" + two(d.getDate());
  if (span > 180 * 86400) return String(d.getFullYear()).slice(-2) + "/" + date;
  if (span <= 1200) return time + ":" + two(d.getSeconds());
  if (wide || span === 86400) return date + " " + time;
  return span > 86400 ? date : time;
};
export function nearest(times: number[], at: number) {
  let i = 0,
    j = times.length;
  while (i < j) {
    const m = (i + j) >>> 1;
    if (times[m] < at) i = m + 1;
    else j = m;
  }
  return i > 0 && (i === times.length || at - times[i - 1] < times[i] - at)
    ? i - 1
    : i;
}
export function missing(
  points: PlotPoint[],
  from: number,
  to: number,
  live: boolean,
) {
  const bands: { from: number; to: number; outage: boolean }[] = [];
  const add = (start: number, end: number, outage = false) => {
    const prev = bands.at(-1);
    if (end <= start) return;
    if (prev && prev.outage === outage && prev.to === start) prev.to = end;
    else bands.push({ from: start, to: end, outage });
  };
  if (!live && points.length && points[0].at - from >= (points[0].gap ?? 300))
    add(from, points[0].at);
  for (const [i, p] of points.entries()) {
    const end = Math.min(to, points[i + 1]?.at ?? to, p.at + (p.gap ?? 300));
    if (p.intervals?.length && (p.value != null || p.outages?.length)) {
      let cursor = p.at;
      for (const [a, b] of p.intervals) {
        add(cursor, Math.min(end, a));
        let start = Math.max(p.at, a);
        for (const [x, y] of p.outages ?? []) {
          if (y <= start || x >= b) continue;
          if (p.value == null) add(start, Math.min(x, b, end));
          add(Math.max(start, x), Math.min(y, b, end), true);
          start = Math.max(start, y);
        }
        if (p.value == null) add(start, Math.min(end, b));
        cursor = Math.max(cursor, b);
      }
      add(cursor, end);
    } else if (p.value == null || p.outage) add(p.at, end, !!p.outage);
    if (!live && i === points.length - 1 && to - end >= (p.gap ?? 300))
      add(end, to);
  }
  return bands;
}

// A shared hatch means every visible series is missing in that interval.
// Per-series gaps still break each individual path.
export function commonGaps(
  series: PlotPoint[][],
  from: number,
  to: number,
  live: boolean,
) {
  if (!series.some((points) => points.length)) return [];
  let intersection = [{ from, to }];
  for (const points of series) {
    if (!points.length) continue;
    const gaps = missing(points, from, to, live).filter((b) => !b.outage);
    const next: typeof intersection = [];
    let j = 0;
    for (const a of intersection) {
      while (j < gaps.length && gaps[j].to <= a.from) j++;
      for (let i = j; i < gaps.length && gaps[i].from < a.to; i++) {
        const b = gaps[i];
        next.push({ from: Math.max(a.from, b.from), to: Math.min(a.to, b.to) });
      }
    }
    intersection = next;
  }
  return intersection;
}
