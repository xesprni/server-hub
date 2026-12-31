import { useLayoutEffect, useRef, type ReactNode } from "react";
import { reduced } from "./useFlip";
// The active button is the thumb's containing block. Its hit area and the
// highlight always share layout, even while fonts or the viewport change.
export function Segments({
  items,
  value,
  choose,
  label,
}: {
  items: { key: string; node: ReactNode }[];
  value: string;
  choose: (key: string) => void;
  label: string;
}) {
  const thumb = useRef<HTMLSpanElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const active = thumb.current?.parentElement as HTMLButtonElement | null;
    if (!active) return;
    if (previous.current && previous.current !== active && !reduced()) {
      const delta =
        previous.current.getBoundingClientRect().left -
        active.getBoundingClientRect().left;
      // Move only the tint. Do not translate the selection or the control itself.
      thumb.current?.firstElementChild?.animate(
        [
          { translate: delta + "px 0", opacity: 0.5 },
          { translate: "0 0", opacity: 0 },
        ],
        { duration: 220, easing: "cubic-bezier(.22,1,.36,1)" },
      );
    }
    previous.current = active;
  }, [value]);
  return (
    <div role="group" aria-label={label} className="segmented">
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          className={"segmented-btn " + (it.key === value ? "is-active" : "")}
          aria-pressed={it.key === value}
          onClick={() => choose(it.key)}
        >
          {it.key === value && (
            <span className="segmented-thumb" ref={thumb} aria-hidden>
              <span />
            </span>
          )}
          {it.node}
        </button>
      ))}
    </div>
  );
}
