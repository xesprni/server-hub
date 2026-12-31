import { useState } from "react";
import { english } from "../locale";
const root = document.documentElement;
const system = matchMedia("(prefers-color-scheme: dark)");
function apply() {
  const mode = localStorage.getItem("hub.mode") || "light";
  root.dataset.mode =
    mode === "system" ? (system.matches ? "dark" : "light") : mode;
  root.dataset.theme = localStorage.getItem("hub.theme") || "harbor";
  root.lang = english ? "en" : "zh-CN";
  document.title = english ? "Server Hub · Console" : "Server Hub · 运维台";
}
apply();
system.addEventListener("change", apply);
export function useAppearance() {
  const [open, show] = useState(false);
  function set(key: string, value: string) {
    localStorage.setItem("hub." + key, value);
    if (key === "language") {
      location.reload();
      return;
    }
    apply();
  }
  return {
    open,
    show,
    set,
    mode: localStorage.getItem("hub.mode") || "light",
    theme: root.dataset.theme,
    language: english ? "en" : "zh",
  };
}
