import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

export function TableScroll({ children }: { children: ReactNode }) {
  const scroll = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const el = scroll.current!;
    const update = () =>
      setMore(el.scrollWidth - el.scrollLeft - el.clientWidth > 1);
    const observer = new ResizeObserver(update);
    observer.observe(el);
    const table = el.querySelector("table");
    if (table) observer.observe(table);
    el.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, []);
  return (
    <div className="table-card" data-more={more}>
      <div className="table-scroll" ref={scroll}>
        {children}
      </div>
    </div>
  );
}
