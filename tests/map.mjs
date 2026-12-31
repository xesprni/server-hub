import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  coordinates,
  probeOrigin,
} from "../console/src/monitor/map/coordinates.ts";
import {
  projectLonLat,
  onGlobe,
  views,
  south,
  north,
} from "../console/src/monitor/map/projection.ts";
import { greatCircle, routePath } from "../console/src/monitor/map/routes.ts";
import { layout, overlaps } from "../console/src/monitor/map/layout.ts";

assert.deepEqual(coordinates(0, 0), { lon: 0, lat: 0 });
for (const [lon, lat] of [
  [null, 0],
  [1, undefined],
  ["", 0],
  [Infinity, 4],
  [2, NaN],
  [181, 0],
  [0, -91],
])
  assert.equal(coordinates(lon, lat), null);
for (const invalid of ["", "22,", ",12", "12,0,4", "91,120", "3,Infinity"])
  assert.equal(probeOrigin(invalid), null);
assert.deepEqual(probeOrigin("0, 0"), { lon: 0, lat: 0 });
assert(!onGlobe({ lon: 10, lat: 89 }));
assert(!onGlobe({ lon: 0, lat: -57 }));
for (const lat of [south, -30, 0, 30, 60, north]) {
  assert.equal(projectLonLat(-180, lat).x, 0);
  assert.equal(projectLonLat(180, lat).x, 1000);
}
assert.equal(projectLonLat(0, north).y, 0);
assert.equal(projectLonLat(0, south).y, 460);
const source = { lon: 121.4737, lat: 31.2304 };
const coast = [
  { lon: -121.8863, lat: 37.3382 },
  { lon: -118.2437, lat: 34.0522 },
];
for (const destination of coast)
  for (const [a, b] of [
    [source, destination],
    [destination, source],
  ]) {
    const parts = greatCircle(a, b);
    assert.equal(parts.length, 2);
    const west = parts[0].at(-1),
      east = parts[1][0];
    assert.equal(Math.abs(west.lon), 180);
    assert.equal(west.lon, -east.lon);
    assert.equal(west.lat, east.lat);
    for (const p of parts.flat()) assert(Math.abs(p.lon) > 90);
    assert.equal(routePath(a, b).match(/M/g).length, 2);
  }
assert.equal(routePath(source, source), "");
for (const pts of [
  [0, 0, 180, 0],
  [180, 12, -180, 31],
  [179, -55, -179, 81],
  [-180, 30, 170, -20],
  [167, 75, -13, 70],
]) {
  const [x, y, u, v] = pts;
  for (const line of greatCircle({ lon: x, lat: y }, { lon: u, lat: v })) {
    for (let i = 0; i < line.length; i++) {
      assert.ok(coordinates(line[i].lon, line[i].lat));
      if (i) assert(Math.abs(line[i].lon - line[i - 1].lon) <= 180);
    }
  }
}
console.log(
  "PASS projection, unlocated vs zero, seams in both directions, polar and antipodal cases",
);

const anchors = [
  ...Array.from({ length: 30 }, (_, i) => ({
    id: String(i),
    x: 816 + i * 0.01,
    y: 193 + i * 0.01,
  })),
  { id: "origin", probe: true, x: 816, y: 193 },
  { id: "NW", x: 0, y: 0 },
  { id: "SE", x: 1000, y: 460 },
];
for (const small of [true, false])
  for (const [focus, [x, y, w, h]] of Object.entries(views)) {
    const result = layout(anchors, focus, small);
    assert.deepEqual(result, layout([...anchors].reverse(), focus, small));
    for (const p of result) {
      const input = anchors.find((a) => a.id === p.id);
      assert.equal(p.x, input.x);
      assert.equal(p.y, input.y);
      if (!p.box) continue;
      const b = p.box;
      assert(b.x - b.w / 2 >= x + 6 && b.x + b.w / 2 <= x + w - 6);
      assert(b.y - b.h / 2 >= y + 6 && b.y + b.h / 2 <= y + h - 6);
      for (const q of result) {
        assert(!overlaps(b, { ...q, w: 2 * q.radius, h: 2 * q.radius }, 9));
        if (q !== p && q.box) assert(!overlaps(b, q.box, 9.99));
      }
    }
    if (focus === "global") assert(result.filter((p) => p.box).length >= 20);
  }
console.log(
  "PASS deterministic dense and edge layouts, protected anchor and label boxes",
);

// Validate the actual compact SVG data rather than a separate test map.
const data = JSON.parse(
  readFileSync(
    new URL("../console/src/monitor/map/physical.json", import.meta.url),
  ),
);
function decode(s, area) {
  return s
    .split("M")
    .slice(1)
    .map((path) => {
      assert.equal(path.endsWith("z"), area);
      let x = 0,
        y = 0;
      const fields = path.match(/-?\d+/g).map(Number),
        points = [];
      for (let i = 0; i < fields.length; i += 2) {
        x += fields[i];
        y += fields[i + 1];
        assert(
          x >= 0 && x <= 1000 * data.scale && y >= 0 && y <= 460 * data.scale,
        );
        if (points.length)
          assert(Math.abs(points.at(-1)[0] - x) < 500 * data.scale);
        points.push([x, y]);
      }
      if (area) points.push(points[0]);
      return points;
    });
}
const polygons = decode(data.land, true),
  lakes = decode(data.lakes, true),
  borders = decode(data.borders, false);
function inside(rings, x, y) {
  let within = false;
  for (const path of rings)
    for (let i = 1; i < path.length; i++) {
      const [a, b] = path[i - 1],
        [c, d] = path[i];
      if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a)
        within = !within;
    }
  return within;
}
for (const [lon, lat, land] of [
  [103.82, 1.36, true],
  [121.2, 16.1, true],
  [109.8, 19.2, true],
  [120.95, 23.9, true],
  [142.7, 43.6, true],
  [127.3, 36.5, true],
  [123, 35, false],
  [119.4, 24, false],
  [51.3, 42, false],
  [34, 43, false],
  [-82.45, 45.77, true],
  [-87, 43, false],
  [-81.6, 42.2, false],
  [-77.8, 43.7, false],
  [-87.4, 47.6, false],
  [-82.3, 44.6, false],
  [33, -1, false],
]) {
  const { x, y } = projectLonLat(lon, lat),
    a = x * data.scale,
    b = y * data.scale;
  assert.equal(
    inside(polygons, a, b) && !inside(lakes, a, b),
    land,
    String([lon, lat]),
  );
}
const segments = new Set();
for (const path of borders)
  for (let i = 1; i < path.length; i++) {
    const key = [String(path[i - 1]), String(path[i])].sort().join(":");
    assert(!segments.has(key));
    segments.add(key);
  }
assert(segments.size > 1800);
console.log(
  "PASS geographic checkpoints, valid path bounds and unique land border segments",
  polygons.length,
  lakes.length,
  borders.length,
  segments.size,
);
