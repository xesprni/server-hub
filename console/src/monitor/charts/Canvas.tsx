import { useId, useMemo, useLayoutEffect, useRef, useState } from "react";
import type { Plot } from "../../series";
import { Trace, scale } from "./Trace";
import { readingAt } from "../../chart";
import { ceiling, timeLabel, commonGaps, nearest } from "./model";
import { phrase, txt } from "../../locale";
import { show } from "../../series";
import { format } from "../../telemetry";
export type WindowControls = {
  axis: number[];
  times: number[];
  cursor?: number;
  live: boolean;
  waiting: boolean;
  move: (v?: number) => void;
  zoom: (a: number, b: number) => void;
};
export function Canvas({
  items,
  controls,
  height = 114,
  inspector = false,
}: {
  items: Plot[];
  controls: WindowControls;
  height?: number;
  inspector?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, size] = useState(300),
    [drag, start] = useState<number>();
  useLayoutEffect(() => {
    if (!ref.current) return;
    const obs = new ResizeObserver(([e]) =>
      size(Math.max(120, Math.round(e.contentRect.width))),
    );
    obs.observe(ref.current);
    return () => obs.disconnect();
  }, []);
  const {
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
  const threshold = shared ? items[0].threshold : null;
  const max = useMemo(
    () =>
      unit === "%"
        ? 100
        : ceiling(
            items.reduce(
              (v, it) =>
                it.points.reduce(
                  (m, p) => Math.max(m, p.value ?? 0),
                  Math.max(v, it.threshold ?? 0),
                ),
              0,
            ),
          ),
    [unit, items],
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
  const position = (clientX: number) => {
    const at =
      from +
      Math.max(
        0,
        Math.min(
          1,
          (clientX - ref.current!.getBoundingClientRect().left - box.left) /
            (box.right - box.left),
        ),
      ) *
        span;
    return times[nearest(times, at)] ?? at;
  };
  const label = (n: number) =>
    inspector || unit.startsWith("B")
      ? show(n, unit)
      : format(n, unit === "%" ? "%" : "");
  return (
    <div
      ref={ref}
      className="chart-stage"
      tabIndex={0}
      role="group"
      aria-label={items.map((i) => i.label).join(", ") + phrase("趋势")}
      onKeyDown={(e) => {
        if (
          !["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(e.key)
        )
          return;
        if (!inspector || e.key !== "Escape") e.preventDefault();
        if (e.key === "Escape") {
          move();
          start(undefined);
          return;
        }
        const i =
          cursor == null
            ? e.key === "ArrowLeft"
              ? times.length
              : -1
            : nearest(times, cursor);
        move(
          times[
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
        );
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const at = position(e.clientX);
        move(at);
        start(at);
      }}
      onPointerMove={(e) => move(position(e.clientX))}
      onPointerUp={(e) => {
        const end = position(e.clientX);
        if (
          drag != null &&
          Math.abs(nearest(times, drag) - nearest(times, end)) >= 2
        ) {
          zoom(Math.min(drag, end), Math.max(drag, end));
          move();
        }
        start(undefined);
      }}
      onPointerCancel={() => {
        start(undefined);
        move();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse" && drag == null) move();
      }}
      onBlur={() => move()}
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
                {!!threshold && (
                  <path
                    className="chart-threshold-line"
                    d={"M" + box.left + " " + y(threshold) + "H" + box.right}
                  />
                )}
              </>
            )}
            {items.map((it, i) => (
              <Trace
                key={i}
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
                    x={x(Math.min(drag, cursor))}
                    width={Math.abs(x(drag) - x(cursor))}
                    y={box.top}
                    height={box.base - box.top}
                  />
                )}
                <path
                  className="chart-crosshair-line"
                  d={"M" + x(cursor) + " " + box.top + "V" + box.base}
                />
                {items.map((it, i) => {
                  const v = readingAt(it.points, cursor)?.value;
                  return v == null ? null : (
                    <circle
                      key={i}
                      cx={x(cursor)}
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
            <div className="cross-tip">
              {timeLabel(cursor, span, true)} ·{" "}
              {items.map((it, i) => {
                const p = readingAt(it.points, cursor);
                return (
                  <span key={i}>
                    <i
                      className="carrier-swatch"
                      style={{ background: it.color }}
                    />
                    {items.length > 1 && it.label + " "}
                    {p?.value == null
                      ? p?.outage
                        ? phrase("中断")
                        : phrase("缺测")
                      : show(p.value, it.unit)}
                  </span>
                );
              })}
            </div>
          )}
          {!items.some((t) =>
            t.points.some((p) => p.value != null || p.outage),
          ) && <span className="no-values">{phrase("暂无读数")}</span>}
        </>
      )}
    </div>
  );
}
