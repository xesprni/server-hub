import { readPreference, savePreference } from "../preferences";
import { useSyncExternalStore } from "react";
import { english } from "../locale";
export const accents = ["cobalt", "alpine", "titanium", "amber"] as const;
const root = document.documentElement,
  system = matchMedia("(prefers-color-scheme: dark)");
function read() {
  const saved = readPreference("hub.theme");
  const theme = accents.find((n) => n === saved) ?? "cobalt",
    mode = readPreference("hub.mode") || "light",
    dark = mode === "dark" || (mode === "system" && system.matches);
  const reduced = readPreference("hub.reduced") === "true";
  Object.assign(root.dataset, {
    theme: dark ? "dark" : "light",
    accent: theme,
    reducedMotion: String(reduced),
  });
  root.lang = english ? "en" : "zh-CN";
  return { theme, mode, dark, reduced };
}
let current = read();
const subscribers = new Set<() => void>();
const subscribe = (f: () => void) => {
  subscribers.add(f);
  return () => {
    subscribers.delete(f);
  };
};
function apply() {
  current = read();
  subscribers.forEach((fn) => fn());
}
system.addEventListener("change", apply);
// Changing language reloads the document. Let a mounted editor defer both
// the preference write and the reload until the user confirms leaving.
type LanguageGuard = (commit: () => void) => void;
let guard: LanguageGuard | undefined;
export function guardLanguageChange(fn: LanguageGuard) {
  guard = fn;
  return () => {
    if (guard === fn) guard = undefined;
  };
}
export function setPreference(k: string, v: string) {
  if (k === "language") {
    const commit = () => {
      savePreference("hub.language", v);
      location.reload();
    };
    if (guard) guard(commit);
    else commit();
    return;
  }
  savePreference("hub." + k, v);
  apply();
}
export const useAppearance = () =>
  useSyncExternalStore(subscribe, () => current);
