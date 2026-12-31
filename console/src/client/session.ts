// The lifetime owns requests, polling, sockets and every component in the
// authenticated tree. A delayed completion must never touch a later login.
let current = new AbortController();
let version = 0;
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
export const token = () => sessionStorage.getItem("session");
function replace(value: string | null, reason: string) {
  const old = current;
  current = new AbortController();
  message = reason;
  sessionStorage.removeItem("session");
  for (const k of Object.keys(sessionStorage))
    if (k.startsWith("upload:")) sessionStorage.removeItem(k);
  if (value) sessionStorage.setItem("session", value);
  version++;
  old.abort();
  for (const listener of listeners) listener();
}
export function enter(value: string, signal: AbortSignal) {
  signal.throwIfAborted();
  replace(value, "");
}
export function invalidate(signal: AbortSignal, reason = "") {
  if (signal === current.signal) replace(null, reason);
}
// A back-forward cache restore must revalidate before displaying any data.
window.addEventListener("pagehide", (e) => {
  if (e.persisted) replace(token(), "");
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
export const sessionRevision = () => version;
