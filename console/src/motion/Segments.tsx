import { useLayoutEffect, useRef, type ReactNode } from "react";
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
  const ref = useRef<HTMLDivElement>(null),
    ready = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current!,
      active = el.querySelector<HTMLElement>(".is-active"),
      thumb = el.querySelector<HTMLElement>(".segmented-thumb")!;
    if (!active) return;
    function sync() {
      if (!active) return;
      thumb.style.width = active.offsetWidth + "px";
      thumb.style.transform = "translateX(" + (active.offsetLeft - 3) + "px)";
    }
    if (!ready.current) thumb.style.transition = "none";
    sync();
    void thumb.offsetWidth;
    thumb.style.transition = "";
    ready.current = true;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    observer.observe(active);
    return () => observer.disconnect();
  }, [value]);
  return (
    <div ref={ref} role="group" aria-label={label} className="segmented">
      <span className="segmented-thumb" aria-hidden />
      {items.map((it) => (
        <button
          type="button"
          key={it.key}
          className={"segmented-btn " + (it.key === value ? "is-active" : "")}
          aria-pressed={it.key === value}
          onClick={() => choose(it.key)}
        >
          {it.node}
        </button>
      ))}
    </div>
  );
}
