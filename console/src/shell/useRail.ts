import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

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
  // Carry the former single preference forward until a size is customized.
  const legacy = localStorage.getItem("hub.rail");
  const defaults: Preferences =
    legacy === "compact" || legacy === "open"
      ? { medium: legacy, desktop: legacy }
      : {};
  try {
    return {
      ...defaults,
      ...JSON.parse(localStorage.getItem(storage) ?? "{}"),
    };
  } catch {
    return defaults;
  }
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

  function toggle() {
    if (phone) return show(!drawer);
    const next: Preferences = { ...pref, [size]: compact ? "open" : "compact" };
    choose(next);
    localStorage.setItem(storage, JSON.stringify(next));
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
