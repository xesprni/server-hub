import { observe } from "./gauges.js";
import * as core from "../build/index_bg.js";
export { core };
export const time = () => Math.floor(Date.now() / 1000);
export const valid = (s) =>
  typeof s === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(s);
export function bucket(previous, host, s, at, step, ok) {
  const b = previous || {
    host,
    source: s.source,
    step,
    at,
    n: 0,
    total: 0,
    peak: null,
    bytes: 0,
    failed: 0,
    detail: {},
  };
  b.n++;
  if (s.value !== null) {
    b.total += s.value;
    b.peak = Math.max(b.peak ?? s.value, s.value);
    b.minimum = Math.min(b.minimum ?? s.value, s.value);
    b.valid = (b.valid ?? b.n - 1) + 1;
  } else if (!b.valid) {
    b.valid = 0;
    b.peak = null;
  }
  if (!ok) b.failed++;
  if (Number.isSafeInteger(s.bytes) && s.bytes >= 0) b.bytes += s.bytes;
  if (s.source === "host") observe(b, s.detail ?? {});
  const d =
    s.detail && JSON.stringify(s.detail).length <= 4096 ? { ...s.detail } : {};
  // Rollup metadata is assigned here, not accepted from a sample.
  for (const key of [
    "gauges",
    "intervals",
    "outages",
    "coverage",
    "outageWindows",
    "maxLoss",
    "lost",
    "minimum",
    "legacy",
    "peak",
    "rollup",
    "attempts",
    "loss",
  ])
    delete d[key];
  const { loss, attempts } = s.detail || {};
  if (Number.isFinite(loss) && loss >= 0 && loss <= 1) {
    b.maxLoss = Math.max(b.maxLoss ?? 0, loss);
    if (loss === 1) b.outages = (b.outages ?? 0) + 1;
    if (Number.isSafeInteger(attempts) && attempts > 0 && attempts <= 5) {
      b.attempts = (b.attempts || 0) + attempts;
      b.lost = (b.lost || 0) + attempts * loss;
    } else if (b.n === 1) d.loss = loss;
  }
  if (b.attempts > 0)
    Object.assign(d, { loss: b.lost / b.attempts, attempts: b.attempts });
  b.detail = d;
  return b;
}
export const windowFor = (at, settings, step) =>
  !settings
    ? step
    : at < settings.effective
      ? settings.previous
      : settings.window;
