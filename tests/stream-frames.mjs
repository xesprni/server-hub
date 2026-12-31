import { strict as assert } from "node:assert";
import { backoff, retryLimit } from "../console/src/monitor/retry.ts";
import { isFrame, isSnapshot } from "../console/src/monitor/frames.ts";
for (const bad of [
  null,
  {},
  { at: 1, samples: [null] },
  { at: 1, samples: [{ source: "host", value: "x" }] },
])
  assert(!isFrame(bad));
assert(isFrame({ at: 1, samples: [{ source: "host", value: 0 }] }));
assert(
  !isSnapshot({ id: "h", online: true, at: 1, lines: [null], alerts: [] }),
);
assert(isSnapshot({ id: "h", online: true, at: 1, lines: [], alerts: [] }));
assert(backoff(0, 0) < backoff(0, 1));
assert.equal(retryLimit, 6);
for (let i = 0; i < 8; i++)
  for (const r of [0, 0.5, 1])
    assert(backoff(i, r) > 0 && backoff(i, r) <= 30000);
console.log("PASS typed frames, jitter and retry budget");
