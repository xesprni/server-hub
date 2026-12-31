import { useLayoutEffect, useRef } from "react";
export const reduced = () =>
  document.documentElement.dataset.reducedMotion === "true" ||
  matchMedia("(prefers-reduced-motion:reduce)").matches;
export function useFlip(key: string) {
  const ref = useRef<HTMLDivElement>(null),
    previous = useRef(new Map<string, DOMRect>());
  const capture = () => {
    const cards = ref.current?.querySelectorAll<HTMLElement>("[data-flip]");
    if (!cards || reduced()) return;
    previous.current = new Map(
      [...cards].map((n) => [n.dataset.flip!, n.getBoundingClientRect()]),
    );
  };
  useLayoutEffect(() => {
    if (!reduced())
      ref.current?.querySelectorAll<HTMLElement>("[data-flip]").forEach((n) => {
        const old = previous.current.get(n.dataset.flip!);
        if (!old) return;
        n.getAnimations().forEach((a) => a.cancel());
        const rect = n.getBoundingClientRect(),
          x = old.x - rect.x,
          y = old.y - rect.y;
        if (x || y)
          n.animate(
            [{ translate: x + "px " + y + "px" }, { translate: "0 0" }],
            { duration: 240, easing: "cubic-bezier(.22,1,.36,1)" },
          );
      });
    previous.current.clear();
  }, [key]);
  return { ref, capture };
}
