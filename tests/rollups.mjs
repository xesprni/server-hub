import assert from "node:assert/strict";
import { intervalPoint } from "../console/src/monitor/charts/interval.ts";
import { stats, missing } from "../console/src/monitor/charts/model.ts";
import {
  geometry,
  highlightAt,
  snapBucket,
  readingAt,
} from "../console/src/chart.ts";
import { observe, ioRates } from "../monitor-worker/sampling/gauges.js";
const b = {};
for (const v of [95, 20])
  observe(b, {
    memory: 100,
    ram: v,
    rx: v,
    system: { gpu: v },
    disk: [{ size: 100, free: 100 - v }],
  });
for (const k of ["memory", "disk", "rx", "gpu"])
  assert.deepEqual(
    b.gauges[k].map((x) => Number(x.toFixed(8))),
    [115, 2, 20, 95],
  );
const cfg = {};
b.step = 300;
for (const [at, n] of [
  [1, 500],
  [3, 560],
  [6, 50],
  [900, 900],
])
  ioRates(cfg, b, [{ size: 9000, read: n, written: n * 2 }], at);
assert.deepEqual(b.gauges.read, [30, 1, 30, 30]);
const sample = {
  at: 0,
  source: "host",
  detail: { window: 3600, gauges: b.gauges },
};
const memory = intervalPoint(sample, "memory", 20, 300, false);
assert.equal(memory.value, 57.5);
assert.equal(stats([memory]).peak, 95);
const sparse = intervalPoint(
  {
    at: 0,
    detail: {
      window: 43200,
      coverage: 1 / 12,
      intervals: [[39600, 43200]],
      peak: 90,
    },
  },
  "cpu",
  20,
  300,
  false,
);
assert.deepEqual(missing([sparse], 0, 43200, false), [
  { from: 0, to: 39600, outage: false },
]);
const series = [sparse, { at: 43200, value: 42, gap: 43200 }];
const x = geometry(series, 0, 86400).x;
assert.equal(geometry([sparse], 0, 43200).dots[0].x, 550);
for (const at of [0, 39600]) {
  const cursor = snapBucket([{ points: series }], at, at === 0 ? 0 : 43200);
  assert.equal(cursor, 0);
  assert.equal(x(highlightAt(series, cursor)), x(39600));
  assert.equal(readingAt(series, cursor).coverage, 1 / 12);
}
assert.equal(snapBucket([{ points: series }], 43200, 43200), 43200);
assert.equal(highlightAt(series, 43200), 43200);
assert.equal(highlightAt([{ at: 0, value: null, intervals: [[1, 2]] }], 0), 0);
const partial = intervalPoint(
  {
    at: 0,
    detail: {
      window: 3600,
      coverage: 1,
      intervals: [[0, 3600]],
      outages: [[0, 3300]],
      attempts: 23,
      loss: 22 / 23,
      maxLoss: 1,
    },
  },
  "loss",
  (100 * 22) / 23,
  300,
  false,
);
assert.deepEqual(missing([partial], 0, 3600, false), [
  { from: 0, to: 3300, outage: true },
]);
const r = stats([partial, { value: 0, at: 3600, weight: 1 }]);
assert.equal(r.peak, 100);
assert(Math.abs(r.mean - 2200 / 24) < 1e-8);
console.log(
  "PASS weighted mean and peak, missing spans, outages and disk counter resets",
);
