import { readPreference, savePreference } from "../preferences";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

const desktop = matchMedia("(min-width: 768px)");
const wide = matchMedia("(min-width: 1240px)");
const viewport = () =>
  !desktop.matches ? "phone" : wide.matches ? "desktop" : "medium";
function subscribe(onChange: () => void) {
  const queries = [desktop, wide];
  for (const query of queries) query.addEventListener("change", onChange);
  return () => {
    for (const query of queries) query.removeEventListener("change", onChange);
  };
}

type Preference = "open" | "compact";
type Preferences = Partial<Record<"medium" | "desktop", Preference>>;
const storage = "server-hub:rail-pref";
function preferences(): Preferences {
  // The old control could only express a desktop choice.
  const legacy = readPreference("hub.rail");
  const result: Preferences = {};
  if (legacy === "compact" || legacy === "open") result.desktop = legacy;
  try {
    const values = JSON.parse(readPreference(storage) ?? "{}");
    if (values && typeof values === "object" && !Array.isArray(values)) {
      for (const tier of ["desktop", "medium"] as const) {
        const value = values[tier];
        if (value === "compact" || value === "open") result[tier] = value;
      }
    }
  } catch {
    // Retain the legacy choice if the new preference is corrupt.
  }
  return result;
}

export function useRail() {
  const size = useSyncExternalStore(subscribe, viewport);
  const [pref, choose] = useState(preferences);
  const [drawer, show] = useState(false);
  const phone = size === "phone";
  const compact =
    !phone &&
    (pref[size] === "compact" || (pref[size] !== "open" && size === "medium"));
  const mobile = phone && drawer;
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useLayoutEffect(() => {
    if (!phone) show(false);
    if (mobile) dismiss.current?.focus({ preventScroll: true });
    else if (wasOpen.current) trigger.current?.focus({ preventScroll: true });
    wasOpen.current = mobile;
  }, [mobile, phone]);

  useEffect(() => {
    if (!mobile) return;
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.repeat ||
        document.querySelector("dialog[open]")
      )
        return;
      event.preventDefault();
      show(false);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [mobile]);

  function toggle() {
    if (phone) return show(!drawer);
    const next: Preferences = { ...pref, [size]: compact ? "open" : "compact" };
    choose(next);
    savePreference(storage, JSON.stringify(next));
  }
  return {
    compact,
    mobile,
    phone,
    trigger,
    dismiss,
    toggle,
    close: () => show(false),
  };
}
