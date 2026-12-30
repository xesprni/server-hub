import wasm from "../core.wasm";
export const core = new WebAssembly.Instance(wasm).exports;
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
  b.total += s.value;
  b.peak = Math.max(b.peak, s.value);
  if (!ok) b.failed++;
  if (Number.isSafeInteger(s.bytes) && s.bytes >= 0) b.bytes += s.bytes;
  if (s.detail && JSON.stringify(s.detail).length <= 4096) b.detail = s.detail;
  return b;
}
export function threshold(rule, source) {
  return source === "offline" ? 1 : rule.failures || 3;
}
export function eventFor(host, source, ok, rule, level) {
  const at = time();
  return {
    id: crypto.randomUUID(),
    host,
    source,
    at,
    level,
    status: ok
      ? "recovered"
      : source === "offline"
        ? "offline"
        : level > 1
          ? "multi"
          : "regional",
    priority: rule.priority || "warning",
    recipient: rule.recipient || "default",
    channels: rule.channels || ["webhook", "telegram", "smtp"],
    muted: rule.muteUntil > at || (ok && rule.recovery === false),
  };
}
export const windowFor = (at, settings, step) =>
  !settings
    ? step
    : at < settings.effective
      ? settings.previous
      : settings.window;
