import assert from "node:assert/strict";
import {
  remember,
  snapshot,
  startOfCycle,
} from "../monitor-worker/sampling/snapshot.js";
const at = (m, d) => Date.UTC(2024, m - 1, d) / 1000;
assert.equal(startOfCycle(at(2, 28), 31), at(1, 31));
assert.equal(startOfCycle(at(2, 29), 31), at(2, 29));
assert.equal(startOfCycle(at(1, 3), 20), Date.UTC(2023, 11, 20) / 1000);
const cfg = {
  probes: ["ct", "cu"],
  rules: {
    offline: 120,
    traffic: { reset: 31, limit: 500, adjust: -2, asOf: at(2, 28) },
  },
};
assert.equal(snapshot(cfg, at(2, 27)).online, null);
assert.equal(snapshot(cfg, at(2, 27)).traffic.bytes, null);
const sample = {
  source: "host",
  value: 10,
  bytes: 50,
  detail: { rx: 12, ram: 4, memory: 8 },
};
remember(
  cfg,
  [sample, { source: "ct", ok: false, value: null, detail: { loss: 1 } }],
  at(2, 28),
);
remember(cfg, [sample], at(2, 28) + 2);
const row = snapshot(cfg, at(2, 28) + 3);
assert.equal(row.traffic.bytes, 98);
assert.equal(row.memory, 50);
assert.equal(row.lines[0].ok, false);
assert.equal(row.lines[1].at, undefined);
assert.equal(snapshot(cfg, at(2, 28) + 130).online, false);
assert.equal(snapshot(cfg, at(2, 28) + 130).lines[0].at, undefined);
remember(cfg, [sample], at(2, 29));
assert.equal(snapshot(cfg, at(2, 29)).traffic.bytes, 50);
assert.equal(snapshot(cfg, at(3, 1)).traffic.start, at(2, 29));
console.log(
  "PASS UTC billing cycle, signed adjustment, offline, missing, interrupted",
);
const { renewal } = await import("../monitor-worker/alerts/expiry.js");
const server = {
  host: "lab",
  rules: { renewal: { expires: at(4, 1), lead: 7 }, muteUntil: at(3, 28) },
};
assert.equal(renewal(server, at(3, 20)), null);
assert.equal(renewal(server, at(3, 26)).muted, true);
assert.equal(renewal(server, at(3, 29)), null);
assert.equal(renewal(server, at(4, 1)).status, "expired");
assert.equal(renewal(server, at(4, 2)), null);
console.log("PASS renewal lead, mute, expiry, deduplication");
