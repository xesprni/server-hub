import { CursorTip } from "./CursorTip";
import { useId, useMemo, useLayoutEffect, useRef, useState } from "react";
import type { WindowControls } from "./useCharts";
import { locate } from "./timeline";
import { Trace, scale } from "./Trace";
import { highlightAt } from "../../chart";
import { ceiling, timeLabel, commonGaps, nearest } from "./model";
import { phrase, txt } from "../../locale";
import { show } from "../../series";
import { format } from "../../telemetry";
export function Canvas({
  controls,
  height = 114,
  inspector = false,
}: {
  controls: WindowControls;
  height?: number;
  inspector?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, size] = useState(300);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const obs = new ResizeObserver(([e]) =>
      size(Math.max(120, e.contentRect.width)),
    );
    obs.observe(ref.current);
    return () => obs.disconnect();
  }, []);
  const {
    items,
    brush,
    guide,
    axis: [from, to],
    times,
    cursor,
    move,
    zoom,
    live,
    waiting,
  } = controls;
  const unit = items[0]?.unit ?? "";
  const shared = items.length > 1;
  const pattern = useId().replaceAll(":", "");
  const bands = shared
    ? commonGaps(
        items.map((it) => it.points),
        from,
        to,
        live,
      )
    : [];
  const thresholds = shared
    ? [
        ...new Set(
          items.map((i) => i.threshold).filter((t): t is number => t != null),
        ),
      ]
    : [];
  const [previous, remember] = useState(0);
  const max = useMemo(
    () =>
      unit === "%"
        ? 100
        : ceiling(
            items.reduce(
              (v, it) =>
                it.points.reduce(
                  (m, p) => Math.max(m, p.peak ?? 0, p.value ?? 0),
                  Math.max(v, it.threshold ?? 0),
                ),
              0,
            ),
            live ? previous : 0,
          ),
    [unit, items, live, previous],
  );
  useLayoutEffect(
    () => remember(live && !waiting ? max : 0),
    [live, waiting, max],
  );
  const box = useMemo(
    () => ({
      left: unit.startsWith("B") ? 70 : inspector ? 60 : 38,
      top: 10,
      base: height - 24,
      right: w - 5,
      w,
      h: height,
      max,
      from,
      to,
    }),
    [w, height, unit, max, from, to, inspector],
  );
  const { x, y } = scale(box),
    span = to - from,
    ticks = w >= 460 ? 5 : 3;
  const pending = useRef<number | undefined>(undefined);
  const cancel = () => {
    if (pending.current != null) cancelAnimationFrame(pending.current);
    pending.current = undefined;
  };
  useLayoutEffect(() => cancel, [controls.linked, waiting, w]);
  const clear = () => {
    cancel();
    move();
  };
  const fraction = (clientX: number) => {
    const rect = ref.current!.getBoundingClientRect();
    const px = ((clientX - rect.left) * w) / rect.width;
    return Math.max(0, Math.min(1, (px - box.left) / (box.right - box.left)));
  };
  const drag = brush?.visible ? from + span * brush.start : undefined;
  const crosshair =
    guide ??
    (cursor != null && items.length === 1 && controls.read(items[0])
      ? highlightAt(items[0].points, cursor)
      : cursor);
  const label = (n: number) => {
    if (inspector || unit.startsWith("B")) return show(n, unit);
    // Keep the latency axis inside its gutter without moving the plot.
    if (unit.trim() === "ms" && (n >= 1e5 || (n > 0 && n < 0.1))) {
      const tick = n.toExponential(1).replace(".0e", "e").replace("e+", "e");
      return tick.length > 5 ? (
        <tspan textLength={box.left - 6} lengthAdjust="spacingAndGlyphs">
          {tick}
        </tspan>
      ) : tick;
    }
    return format(n, unit === "%" ? "%" : "");
  };
  return (
    <div
      ref={ref}
      className={"chart-stage" + (live ? " is-live" : "")}
      style={{ height }}
      tabIndex={0}
      role="group"
      aria-label={items.map((i) => i.label).join(", ") + phrase("趋势")}
      onKeyDown={(e) => {
        if (
          !["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(e.key)
        )
          return;
        cancel();
        if (!inspector || e.key !== "Escape") e.preventDefault();
        if (e.key === "Escape") {
          move();
          return;
        }
        if (!times.length) return;
        const i =
          cursor == null
            ? e.key === "ArrowLeft"
              ? times.length
              : -1
            : nearest(times, cursor);
        move({
          at: times[
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? times.length - 1
                : Math.max(
                    0,
                    Math.min(
                      times.length - 1,
                      i + (e.key === "ArrowLeft" ? -1 : 1),
                    ),
                  )
          ],
        });
      }}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0 || waiting) return;
        cancel();
        e.currentTarget.setPointerCapture(e.pointerId);
        const start = fraction(e.clientX);
        move(
          { fraction: start },
          { pointer: e.pointerId, start, x: e.clientX },
        );
      }}
      onPointerMove={(e) => {
        if (
          !e.isPrimary ||
          waiting ||
          // Capture loss and a final move can share the same React render.
          (e.buttons &&
            (brush?.pointer !== e.pointerId ||
              !e.currentTarget.hasPointerCapture(e.pointerId)))
        )
          return;
        const { clientX } = e;
        cancel();
        pending.current = requestAnimationFrame(() => {
          pending.current = undefined;
          const visible = brush && Math.abs(clientX - brush.x) >= 6;
          move({ fraction: fraction(clientX) }, brush && { ...brush, visible });
        });
      }}
      onPointerUp={(e) => {
        if (!brush || brush.pointer !== e.pointerId) return;
        cancel();
        const end = fraction(e.clientX);
        const a = locate(controls, { fraction: brush.start }, live).at;
        const b = locate(controls, { fraction: end }, live).at;
        if (
          Math.abs(e.clientX - brush.x) >= 6 &&
          Math.abs(nearest(times, a) - nearest(times, b)) >= 2
        )
          zoom(a, b);
        else move({ fraction: end });
      }}
      onPointerCancel={clear}
      onLostPointerCapture={() => {
        if (brush) clear();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== "touch" && !brush) clear();
      }}
      onBlur={clear}
    >
      {waiting ? (
        <div className="chart-live-wait">
          {txt("等待首帧采样…", "Waiting for the first sample…")}
          <div className="live-wait-bar" />
        </div>
      ) : (
        <>
          <svg
            className="chart-svg graph"
            preserveAspectRatio="none"
            viewBox={"0 0 " + w + " " + height}
            aria-hidden
          >
            {[0, max / 2, max].map((n) => (
              <g key={n}>
                <path
                  d={"M" + box.left + " " + y(n) + "H" + box.right}
                  className={n ? "chart-grid-line" : "chart-zero-line"}
                />
                <text
                  className="chart-axis-text"
                  x={box.left - 4}
                  y={y(n) + 3}
                  textAnchor="end"
                >
                  {label(n)}
                </text>
              </g>
            ))}
            {Array.from({ length: ticks }, (_, i) => {
              const at = from + (span * i) / (ticks - 1);
              return (
                <text
                  key={i}
                  className="chart-axis-text"
                  x={x(at)}
                  y={height - 5}
                  textAnchor={
                    i === 0 ? "start" : i === ticks - 1 ? "end" : "middle"
                  }
                >
                  {span === 86400 && w < 340
                    ? timeLabel(at, 86399) + (i === ticks - 1 ? " +1" : "")
                    : timeLabel(at, span)}
                </text>
              );
            })}
            {shared && (
              <>
                <defs>
                  <pattern
                    id={pattern}
                    width="6"
                    height="6"
                    patternUnits="userSpaceOnUse"
                  >
                    <path
                      d="M-1 1L1 -1M0 6L6 0M5 7L7 5"
                      stroke="var(--status-missing-stripe)"
                      strokeWidth="1.2"
                    />
                  </pattern>
                </defs>
                {bands.map((v, i) => (
                  <rect
                    key={i}
                    data-band="gap"
                    x={x(v.from)}
                    y={box.top}
                    width={Math.max(1, x(v.to) - x(v.from))}
                    height={box.base - box.top}
                    fill={"url(#" + pattern + ")"}
                  />
                ))}
                {thresholds.map((threshold) => (
                  <path
                    key={threshold}
                    data-threshold={threshold}
                    className="chart-threshold-line"
                    d={"M" + box.left + " " + y(threshold) + "H" + box.right}
                  />
                ))}
              </>
            )}
            {items.map((it) => (
              <Trace
                key={it.id}
                plot={it}
                box={box}
                single={items.length === 1}
                live={live}
              />
            ))}
            {cursor != null && (
              <>
                {drag != null && (
                  <rect
                    className="chart-brush-rect"
                    x={x(Math.min(drag, guide ?? cursor))}
                    width={Math.abs(x(drag) - x(guide ?? cursor))}
                    y={box.top}
                    height={box.base - box.top}
                  />
                )}
                <path
                  className="chart-crosshair-line"
                  d={`M${x(crosshair ?? cursor)} ${box.top}V${box.base}`}
                />
                {items.map((it, i) => {
                  const v = controls.read(it)?.value;
                  return v == null ? null : (
                    <circle
                      key={i}
                      cx={x(highlightAt(it.points, cursor))}
                      cy={y(v)}
                      r="3"
                      stroke={it.color}
                      strokeWidth="2"
                      fill="var(--bg-surface)"
                    />
                  );
                })}
              </>
            )}
          </svg>
          {cursor != null && (
            <CursorTip controls={controls} cursor={cursor} span={span} />
          )}
          {!items.some((t) =>
            t.points.some((p) => p.value != null || p.outage),
          ) && <span className="no-values">{phrase("暂无读数")}</span>}
        </>
      )}
    </div>
  );
}
