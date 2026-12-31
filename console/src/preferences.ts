// Browser settings are optional. Keep failed writes in this document and,
// when possible, in this tab across full-page navigation. Never touch auth.
const pending = new Map<string, string>();
const tabKey = (key: string) => "server-hub:temporary:" + key;

export function readPreference(key: string) {
  if (pending.has(key)) return pending.get(key)!;
  try {
    const value = sessionStorage.getItem(tabKey(key));
    if (value !== null) return value;
  } catch {
    // Session storage may be unavailable independently.
  }
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function savePreference(key: string, value: string) {
  let saved = false;
  try {
    const store = localStorage;
    // Avoid replacing settings we cannot read, and detect ignored writes.
    store.getItem(key);
    store.setItem(key, value);
    saved = store.getItem(key) === value;
  } catch {
    // Access denied or quota exhausted.
  }
  if (saved) pending.delete(key);
  else pending.set(key, value);
  try {
    if (saved) sessionStorage.removeItem(tabKey(key));
    else sessionStorage.setItem(tabKey(key), value);
  } catch {
    // The in-memory choice still applies.
  }
}
