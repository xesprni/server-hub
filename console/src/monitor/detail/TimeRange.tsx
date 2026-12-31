import { useLayoutEffect, useRef, useState } from "react";
import { Segments } from "../../motion/Segments";
import { phrase, txt } from "../../locale";

export const ranges = [
  ["live", phrase("实时")],
  ["1", phrase("1 小时")],
  ["6", phrase("6 小时")],
  ["24", phrase("24 小时")],
  ["168", phrase("7 天")],
  ["744", phrase("31 天")],
  ["2160", phrase("90 天")],
  ["8760", phrase("一年")],
].map(([key, node]) => ({ key, node }));
export function TimeRange({
  range,
  choose,
}: {
  range: string;
  choose: (value: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useLayoutEffect(() => {
    const strip = ref.current;
    const active = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!strip || !active) return;
    const update = () => {
      const left = strip.scrollLeft > 0.5;
      const right =
        strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 0.5;
      setEdges((old) =>
        old.left === left && old.right === right ? old : { left, right },
      );
    };
    // Pan only the horizontal strip. A refresh, hover or deliberate pan
    // changes neither the selection nor the available width.
    function reveal(button: HTMLElement) {
      const row = ref.current;
      if (!row) return;
      const box = row.getBoundingClientRect(),
        rect = button.getBoundingClientRect();
      const margin = parseFloat(getComputedStyle(row).scrollPaddingInlineStart);
      if (!button.previousElementSibling) row.scrollLeft = 0;
      else if (!button.nextElementSibling) row.scrollLeft = row.scrollWidth;
      else if (rect.left < box.left + margin)
        row.scrollLeft -= box.left + margin - rect.left;
      else if (rect.right > box.right - margin)
        row.scrollLeft += rect.right - box.right + margin;
      update();
    }
    const focus = (event: FocusEvent) => {
      const button = event.target;
      if (
        button instanceof HTMLButtonElement &&
        button.matches(":focus-visible")
      )
        reveal(button);
    };
    let width = strip.clientWidth,
      content = strip.scrollWidth;
    const observer = new ResizeObserver(() => {
      if (width === strip.clientWidth && content === strip.scrollWidth) return;
      width = strip.clientWidth;
      content = strip.scrollWidth;
      const focused = strip.querySelector<HTMLElement>("button:focus-visible");
      reveal(focused || active);
    });
    reveal(active);
    observer.observe(strip);
    observer.observe(active.parentElement!);
    strip.addEventListener("scroll", update, { passive: true });
    strip.addEventListener("focusin", focus);
    return () => {
      observer.disconnect();
      strip.removeEventListener("scroll", update);
      strip.removeEventListener("focusin", focus);
    };
  }, [range]);
  return (
    <div className="range-viewport">
      {edges.left && (
        <span aria-hidden="true" className="range-edge start">
          ‹
        </span>
      )}
      <div className="range-scroll" ref={ref}>
        <Segments
          items={ranges}
          value={range}
          choose={choose}
          label={txt("时间范围", "Time range")}
        />
      </div>
      {edges.right && (
        <span aria-hidden="true" className="range-edge end">
          ›
        </span>
      )}
    </div>
  );
}
