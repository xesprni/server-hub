import { plottedAt, snapBucket, sampleAt } from "../../chart.ts";
import type { Plot } from "../../series";
import { nearest } from "./model.ts";

export function timeline(source: Plot[], axis: number[], zoom?: number[]) {
  const items = zoom
    ? source.map((plot) => ({
        ...plot,
        points: plot.points.filter((p) => p.at >= zoom[0] && p.at <= zoom[1]),
      }))
    : source;
  const times = new Set<number>();
  for (const { points } of items)
    for (const p of points) if (!p.placeholder) times.add(p.at);
  return { items, axis: zoom ?? axis, times: [...times].sort((a, b) => a - b) };
}

export type Timeline = ReturnType<typeof timeline>;
export type Marker = { at: number } | { fraction: number };

// Resolve against the active plot only. A stationary pointer follows its
// position in the rolling window. Keyboard navigation retains a sample key.
export function locate(view: Timeline, marker: Marker, live: boolean) {
  const {
    items,
    axis: [from, to],
    times,
  } = view;
  if ("at" in marker) {
    const at = marker.at;
    const point = items
      .map((it) => sampleAt(it.points, at))
      .find((p) => p != null);
    return { at, observed: point ? plottedAt(point) : at };
  }
  const at = from + marker.fraction * (to - from);
  if (!live) return { at: snapBucket(items, at, Math.floor(at)), observed: at };
  // Do not snap across holes or to a distant first/last sample.
  const key = times[nearest(times, at)];
  const matched =
    key != null &&
    items.some(({ points }) => {
      const p = sampleAt(points, key);
      return p && Math.abs(key - at) <= (p.gap ?? 0) / 2;
    });
  return { at: matched ? key : Math.round(at), guide: at };
}
