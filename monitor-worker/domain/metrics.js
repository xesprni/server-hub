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
    peak: 0,
    bytes: 0,
    failed: 0,
    detail: {},
  };
  b.n++;
  if (s.value !== null) {
    b.total += s.value;
    b.peak = Math.max(b.peak ?? 0, s.value);
    b.valid = (b.valid ?? b.n - 1) + 1;
  } else if (!b.valid) {
    b.valid = 0;
    b.peak = null;
  }
  if (!ok) b.failed++;
  if (Number.isSafeInteger(s.bytes) && s.bytes >= 0) b.bytes += s.bytes;
  if (s.detail && JSON.stringify(s.detail).length <= 4096) b.detail = s.detail;
  const { loss, attempts } = s.detail || {};
  if (Number.isFinite(loss) && loss >= 0 && loss <= 1) {
    const n =
      Number.isInteger(attempts) && attempts > 0 && attempts <= 5
        ? attempts
        : 1;
    b.attempts = (b.attempts || 0) + n;
    b.lost = (b.lost || 0) + n * loss;
    b.detail = { ...b.detail, loss: b.lost / b.attempts, attempts: b.attempts };
  }
  return b;
}
export const windowFor = (at, settings, step) =>
  !settings
    ? step
    : at < settings.effective
      ? settings.previous
      : settings.window;
