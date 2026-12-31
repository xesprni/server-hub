import { strict as assert } from "node:assert";
import { geometry, readingAt } from "../console/src/chart.ts";
const points = [0, 60, 120, 180, 240, 480].map((at, i) => ({
  at,
  value: i === 2 ? null : i,
  gap: 60,
}));
const g = geometry(points, 0, 500);
assert.equal(g.path.split("M").length, 4);
assert.equal(g.dots.length, 1);
assert.equal(readingAt(points, 177).value, null);
assert.equal(readingAt(points, 420), undefined);
assert.equal(readingAt(points, 180).value, 3);
assert.equal(geometry([], 1, 2).path, "");
assert.equal(geometry(points.slice(0, 1), 0, 0).dots[0].x, 300);
console.log("PASS isolated points, gaps, empty series and synchronized cursor");
