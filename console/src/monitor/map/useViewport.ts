import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { views, type Focus } from "./projection.ts";
import { reduced } from "../../motion/useFlip";
import { useAppearance } from "../../hooks/useAppearance";

const narrow = matchMedia("(max-width:540px)");
function subscribe(change: () => void) {
  narrow.addEventListener("change", change);
  return () => narrow.removeEventListener("change", change);
}

export function useViewport(focus: Focus) {
  const svg = useRef<SVGSVGElement>(null);
  const compact = useSyncExternalStore(subscribe, () => narrow.matches);
  const { reduced: quiet } = useAppearance();
  // The viewBox is animated directly so no React render of the map geometry
  // is needed for intermediate frames. The SVG's intrinsic ratio sets height.
  useLayoutEffect(() => {
    const el = svg.current!;
    const { x, y, width, height } = el.viewBox.baseVal;
    const from = [x, y, width, height],
      to = views[focus];
    let frame = 0;
    const start = performance.now();
    const step = (now: number) => {
      const p = reduced() ? 1 : Math.min(1, Math.max(0, (now - start) / 260));
      const t = 1 - (1 - p) ** 3;
      const box = p === 1 ? to : from.map((n, i) => n + t * (to[i] - n));
      el.setAttribute("viewBox", box.join(" "));
      if (p < 1) frame = requestAnimationFrame(step);
    };
    if (from.some((v, i) => v !== to[i])) step(start);
    return () => cancelAnimationFrame(frame);
  }, [focus, quiet]);
  return { svg, compact };
}
