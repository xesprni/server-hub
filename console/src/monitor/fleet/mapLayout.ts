import type { Snapshot } from "../../telemetry";

export const originRadius = 5;

type Point = { x: number; y: number };
type Bounds = Point & { halfWidth: number; halfHeight: number };
type Marker = Point & {
  left: number;
  top: number;
  name: string;
  rows: Snapshot[];
};

// Coordinates in the SVG are degrees. Resolve collisions in screen pixels,
// reserving the *whole* count and label, plus space around the probe origin.
export function positions(
  groups: Map<string, Snapshot[]>,
  width: number,
  origin: Point | null,
) {
  const pins: Marker[] = [];
  const scale = width / 360;
  const occupied: Bounds[] = origin
    ? [
        {
          x: origin.x * scale,
          y: origin.y * scale,
          halfWidth: originRadius + 2,
          halfHeight: originRadius + 2,
        },
      ]
    : [];
  const gap = 6,
    halfWidth = 31,
    halfHeight = 13;
  const boundX = width / 2 - halfWidth - 4,
    boundY = width / 4 - halfHeight - 4;
  const clamp = (n: number, limit: number) =>
    Math.min(limit, Math.max(-limit, n));
  for (const [name, rows] of [...groups].sort(
    ([a, ra], [b, rb]) =>
      Number(rb[0].asset!.lat) - Number(ra[0].asset!.lat) || a.localeCompare(b),
  )) {
    const a = rows[0].asset!,
      x = Number(a.lon),
      y = -Number(a.lat);
    const xs = new Set([clamp(x * scale, boundX)]),
      ys = new Set([clamp(y * scale, boundY)]);
    for (const p of occupied) {
      for (const sign of [-1, 1]) {
        xs.add(clamp(p.x + sign * (p.halfWidth + halfWidth + gap), boundX));
        ys.add(clamp(p.y + sign * (p.halfHeight + halfHeight + gap), boundY));
      }
    }
    let best: Bounds | undefined,
      distance = Infinity;
    for (const left of xs)
      for (const top of ys) {
        const d = (left - x * scale) ** 2 + (top - y * scale) ** 2;
        if (
          d >= distance ||
          occupied.some(
            (p) =>
              Math.abs(left - p.x) < p.halfWidth + halfWidth + gap - 0.01 &&
              Math.abs(top - p.y) < p.halfHeight + halfHeight + gap - 0.01,
          )
        )
          continue;
        distance = d;
        best = { x: left, y: top, halfWidth, halfHeight };
      }
    // In a very dense map, the region list still exposes every group.
    if (best) {
      pins.push({
        x,
        y,
        left: best.x / scale,
        top: best.y / scale,
        name,
        rows,
      });
      occupied.push(best);
    }
  }
  return pins;
}
