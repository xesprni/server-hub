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
import {
  withGaps,
  missing,
  commonGaps,
  stats,
} from "../console/src/monitor/charts/model.ts";
for (const step of [300, 3600, 10800, 43200]) {
  const series = withGaps([
    { at: 0, gap: step, value: 0 },
    { at: step * 4, gap: step, value: 100, outage: true },
  ]);
  assert.equal(series[1].value, null);
  assert.equal(readingAt(series, 2 * step).value, null);
  assert.equal(stats(series).mean, 50);
  assert.deepEqual(missing(series, 0, 5 * step, false), [
    { from: step, to: 4 * step, outage: false },
    { from: 4 * step, to: 5 * step, outage: true },
  ]);
  assert.deepEqual(commonGaps([series, series], 0, 5 * step, false), [
    { from: step, to: 4 * step },
  ]);
  assert.equal(geometry(series, 0, step * 5).path.split("M").length, 3);
}
console.log(
  "PASS aligned 5 min, 1h, 3h and 12h missing slots vs 0 and 100% loss",
);
assert.deepEqual(commonGaps([[], []], 1, 30, false), []);
assert.deepEqual(commonGaps([], 1, 30, false), []);
