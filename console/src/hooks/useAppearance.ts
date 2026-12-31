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
  document.title = english ? "Server Hub · Console" : "Server Hub · 运维台";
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
export function setPreference(k: string, v: string) {
  savePreference("hub." + k, v);
  if (k === "language") location.reload();
  else apply();
}
export const useAppearance = () =>
  useSyncExternalStore(subscribe, () => current);
