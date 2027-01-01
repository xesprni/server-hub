import { txt } from "../locale";

// The lifetime owns requests, polling, sockets and every component in the
// authenticated tree. A delayed completion must never touch a later login.
let current = new AbortController();
let version = 0;
let lastCheck = -Infinity;
let message = "";
const listeners = new Set<() => void>();
export const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const sessionMessage = () => message;
export const lifetime = () => current.signal;
let storageFailed = false;
export function token() {
  if (storageFailed) return null;
  try {
    return sessionStorage.getItem("session");
  } catch {
    return null;
  }
}
function replace(value: string | null, reason: string) {
  const old = current;
  current = new AbortController();
  message = reason;
  try {
    sessionStorage.removeItem("session");
    for (const k of Object.keys(sessionStorage))
      if (k.startsWith("upload:")) sessionStorage.removeItem(k);
    if (value) sessionStorage.setItem("session", value);
    storageFailed = sessionStorage.getItem("session") !== value;
  } catch {
    storageFailed = true;
  }
  // Always tear down the old authenticated tree, including on storage errors.
  if (value && storageFailed)
    message = txt(
      "浏览器无法保存会话，请启用会话存储后重新登录。",
      "Session storage unavailable. Enable it and sign in again.",
    );
  version++;
  old.abort();
  for (const listener of listeners) listener();
}
export function enter(value: string, signal: AbortSignal) {
  signal.throwIfAborted();
  lastCheck = -Infinity;
  replace(value, "");
  return !storageFailed;
}
export function invalidate(signal: AbortSignal, reason = "") {
  if (signal !== current.signal) return;
  // Do not replay the previous account's deep link or filters on sign-in.
  history.replaceState(null, "", "/");
  replace(null, reason);
}
// Tear down stale commerce capabilities and verify identity on a fresh
// tree without discarding a credential on an indeterminate business denial.
export function verifyAgain(signal: AbortSignal) {
  if (signal === current.signal) replace(token(), "");
}
export function revalidate(signal: AbortSignal) {
  // A live capability ending does not necessarily end the console session.
  // Discard the old tree and verify the current actor and scope again.
  if (signal !== current.signal) return;
  // Avoid remount loops if an upstream repeatedly rejects fresh tickets.
  const now = performance.now();
  if (now - lastCheck < 10000) {
    invalidate(signal);
    return;
  }
  lastCheck = now;
  replace(token(), "");
}
// A back-forward cache restore must revalidate before displaying any data.
window.addEventListener("pagehide", (e) => {
  if (e.persisted) replace(token(), "");
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
export const sessionRevision = () => version;
