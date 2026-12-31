import { strict as assert } from "node:assert";
import { geometry, readingAt, sampleAt } from "../console/src/chart.ts";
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
  ceiling,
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

import { locate, timeline } from "../console/src/monitor/charts/timeline.ts";
const rows = [0, 10, 20, 60, 70].map((at) => ({ at, value: at, gap: 10 }));
const item = { points: withGaps(rows) };
const viewport = timeline([{ points: withGaps(rows.slice(0, -1)) }], [0, 60]);
assert.deepEqual(viewport.times, [0, 10, 20, 60]);
assert.equal(locate(viewport, { fraction: 1 / 3 }, true).at, 20);
const rolled = timeline([{ points: withGaps(rows.slice(1)) }], [10, 70]);
assert.equal(locate(rolled, { fraction: 1 / 6 }, true).at, 20);
assert.equal(locate(rolled, { at: 10 }, true).at, 10);
assert.equal(locate(rolled, { fraction: 0.5 }, true).at, 40);
assert.equal(sampleAt(rows, 40), undefined);
assert.equal(sampleAt(rows, 0).value, 0);
assert.equal(sampleAt([{ at: 19, value: 72, gap: 30 }], 20), undefined);
assert.equal(sampleAt(rows).value, 70);
assert.deepEqual(timeline([item], [0, 70], [10, 60]).times, [10, 20, 60]);
assert.equal(item.points.length, 6);
const partial = [{ at: 0, value: 31, gap: 60, intervals: [[30, 55]] }];
const sparse = timeline([{ points: partial }], [0, 60]);
for (const [fraction, expected] of [
  [0, undefined],
  [0.25, undefined],
  [0.5, 31],
  [0.95, undefined],
]) {
  const pos = locate(sparse, { fraction }, false);
  assert.equal(sampleAt(partial, pos.at, pos.observed)?.value, expected);
}
const key = locate(sparse, { at: 0 }, false);
assert.equal(key.observed, 30);
assert.equal(
  sampleAt([{ ...partial[0], intervals: [[0, 25]] }], key.at, key.observed),
  undefined,
);
assert.equal(ceiling(200.1, 200), 400);
assert.equal(ceiling(199.9, 400), 400);
assert.equal(ceiling(150, 400), 200);
assert.equal(ceiling(199.9), 200);
console.log(
  "PASS rolling cursor, exact links, sparse windows, independent zoom and stable live ticks",
);

const gap = timeline([item], [0, 70], [10, 50]).items[0].points;
assert(gap.at(-1).placeholder);
assert.equal(sampleAt(gap)?.at, 20);
assert.equal(readingAt(gap)?.value, 20);
assert.equal(sampleAt(gap, 40), undefined);
assert.equal(
  sampleAt(timeline([item], [0, 70], [25, 50]).items[0].points),
  undefined,
);
const missingSample = { at: 24, value: null };
assert.equal(
  sampleAt([...gap.slice(0, -1), missingSample, gap.at(-1)]),
  missingSample,
);
console.log("PASS zoomed gap edges, real missing samples and empty windows");
