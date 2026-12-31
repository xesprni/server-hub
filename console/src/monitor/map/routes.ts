import { projectLonLat, rad, svgPoint } from "./projection.ts";
import type { Coordinates } from "./coordinates";

function vector({ lon, lat }: Coordinates) {
  const lambda = lon * rad,
    phi = lat * rad;
  return [
    Math.cos(phi) * Math.cos(lambda),
    Math.cos(phi) * Math.sin(lambda),
    Math.sin(phi),
  ];
}
const location = (v: number[]) => ({
  lon: Math.atan2(v[1], v[0]) / rad,
  lat: Math.atan2(v[2], Math.hypot(v[0], v[1])) / rad,
});

// Trace a great circle in its own plane. Longitude jumps are split where
// the chord intersects the negative x half of the y=0 meridian plane.
export function greatCircle(
  from: Coordinates,
  to: Coordinates,
): Coordinates[][] {
  const a = vector(from),
    b = vector(to);
  const cos = Math.min(
    1,
    Math.max(
      -1,
      a.reduce((s, n, i) => s + n * b[i], 0),
    ),
  );
  const orth = b.map((v, i) => v - cos * a[i]);
  const norm = Math.hypot(...orth);
  if (norm < 1e-12 && cos > 0) return [];
  // Exact antipodes have no unique shortest arc. Choose a stable tangent.
  const tangent =
    norm > 1e-12
      ? orth.map((x) => x / norm)
      : [-Math.sin(from.lon * rad), Math.cos(from.lon * rad), 0];
  const arc = Math.atan2(norm, cos);
  const steps = 44;
  const paths: Coordinates[][] = [[from]];
  let previous = from,
    u = a;
  for (let k = 1; k <= steps; k++) {
    const t = (k * arc) / steps;
    const v =
      k === steps
        ? b
        : a.map((x, i) => x * Math.cos(t) + tangent[i] * Math.sin(t));
    const p = k === steps ? to : location(v);
    if (Math.abs(p.lon - previous.lon) > 180) {
      const lon = previous.lon > 0 ? 180 : -180;
      const fraction = Math.abs(u[1]) / (Math.abs(u[1]) + Math.abs(v[1]) || 1);
      const { lat } = location(u.map((x, i) => x + (v[i] - x) * fraction));
      paths.at(-1)!.push({ lon, lat });
      paths.push([{ lon: -lon, lat }]);
    }
    paths.at(-1)!.push(p);
    previous = p;
    u = v;
  }
  return paths;
}
export function routePath(from: Coordinates, to: Coordinates) {
  return greatCircle(from, to)
    .map(
      (path) =>
        "M" + path.map((p) => svgPoint(projectLonLat(p.lon, p.lat))).join("L"),
    )
    .join("");
}
