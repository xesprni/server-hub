import { useId, useMemo, useLayoutEffect, useRef, useState, memo } from "react";
import type { Plot } from "../../series";
import { geometry, readingAt } from "../../chart";
import { ceiling, timeLabel, missing, nearest } from "./model";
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
type Box = {
  w: number;
  h: number;
  left: number;
  base: number;
  top: number;
  right: number;
  from: number;
  to: number;
  max: number;
};
function scale(b: Box) {
  const x = (n: number) =>
    b.left + ((n - b.from) * (b.right - b.left)) / Math.max(1, b.to - b.from);
  const y = (n: number) => b.base - (n * (b.base - b.top)) / b.max;
  return { x, y };
}
const Trace = memo(function Trace({
  box: b,
  plot,
  live,
  single,
}: {
  box: Box;
  plot: Plot;
  live: boolean;
  single: boolean;
}) {
  const id = useId().replaceAll(":", ""),
    { points, color, threshold, loss } = plot,
    { x, y } = scale(b);
  const { path, dots } = geometry(points, b.from, b.to, b.max);
  const last = points.at(-1);
  const stroke = (v: number) =>
    v >= 100
      ? "var(--status-crit)"
      : v > 0
        ? "var(--series-loss)"
        : "var(--status-ok)";
  const bars = new Map<string, string>();
  const overflow: string[] = [];
  for (const p of points) {
    if (p.value == null) continue;
    if (loss) {
      const key = stroke(p.value);
      const half = Math.min(
        5,
        Math.max(0.4, (x(p.at + (p.gap ?? 60)) - x(p.at)) * 0.38),
      );
      bars.set(
        key,
        (bars.get(key) ?? "") +
          "M" +
          (x(p.at) - half).toFixed(1) +
          " " +
          b.base +
          "v-" +
          Math.max(2, b.base - y(p.value)).toFixed(1) +
          "h" +
          (half * 2).toFixed(1) +
          "V" +
          b.base +
          "Z",
      );
    } else if (threshold && p.value > threshold)
      overflow.push(
        "M" + x(p.at).toFixed(2) + " " + y(p.value).toFixed(2) + "h.05",
      );
  }
  const area = path
    .split("M")
    .slice(1)
    .map((seg) => {
      const pts = seg.trim().split("L");
      return (
        "M" +
        seg +
        "L" +
        pts.at(-1)!.split(",")[0] +
        ",110H" +
        pts[0].split(",")[0] +
        "Z"
      );
    })
    .join(" ");
  return (
    <g>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={color} stopOpacity=".19" />
          <stop offset="100%" stopColor={color} stopOpacity=".015" />
        </linearGradient>
        {["gap", "outage"].map((k) => (
          <pattern
            key={k}
            id={id + k}
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M-1 1L1 -1M0 6L6 0M5 7L7 5"
              stroke={
                k === "gap"
                  ? "var(--status-missing-stripe)"
                  : "var(--outage-stripe)"
              }
              strokeWidth="1.2"
            />
          </pattern>
        ))}
      </defs>
      {single &&
        missing(points, b.from, b.to, live).map((band, i) => {
          const w = Math.max(2, x(band.to) - x(band.from));
          return (
            <g
              key={i}
              data-band={band.outage ? "outage" : "gap"}
              transform={"translate(" + x(band.from) + " " + b.top + ")"}
            >
              {band.outage && (
                <rect
                  width={w}
                  height={b.base - b.top}
                  fill="var(--outage-band)"
                />
              )}
              <rect
                width={w}
                height={b.base - b.top}
                fill={"url(#" + id + (band.outage ? "outage" : "gap") + ")"}
              />
            </g>
          );
        })}
      {threshold && single && (
        <path
          className="chart-threshold-line"
          d={"M" + b.left + " " + y(threshold) + "H" + b.right}
        />
      )}
      {loss ? (
        [...bars].map(([fill, d]) => (
          <path key={fill} d={d} fill={fill} className="impulses" />
        ))
      ) : (
        <>
          <g
            transform={
              "translate(" +
              b.left +
              " " +
              (b.top - (b.base - b.top) * 0.1) +
              ") scale(" +
              (b.right - b.left) / 600 +
              " " +
              (b.base - b.top) / 100 +
              ")"
            }
          >
            {single && <path d={area} fill={"url(#" + id + ")"} />}
            <path
              className="wave"
              d={path}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
              stroke={color}
              strokeWidth="1.65"
              fill="none"
            />
          </g>
          <path
            d={overflow.join(" ")}
            stroke="var(--status-warn)"
            strokeLinecap="round"
            strokeWidth={overflow.length > 60 ? 2 : 3.5}
          />
          {dots.map((p, i) => (
            <circle
              key={i}
              cx={b.left + (p.x * (b.right - b.left)) / 600}
              cy={b.base - ((110 - p.y) * (b.base - b.top)) / 100}
              r="2.1"
              fill={color}
            />
          ))}
          {last?.value != null && (
            <circle
              cx={x(last.at)}
              cy={y(last.value)}
              r="2.9"
              fill={color}
              stroke="var(--bg-surface)"
              strokeWidth="1.2"
            />
          )}
        </>
      )}
    </g>
  );
});
export function Canvas({
  items,
  controls,
  height = 114,
}: {
  items: Plot[];
  controls: WindowControls;
  height?: number;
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
      left: unit === "B/s" || unit === "B" ? 62 : 38,
      top: 10,
      base: height - 24,
      right: w - 5,
      w,
      h: height,
      max,
      from,
      to,
    }),
    [w, height, unit, max, from, to],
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
    unit.startsWith("B") ? show(n, unit) : format(n, unit === "%" ? "%" : "");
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
        e.preventDefault();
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
                  {w < 320 && span === 86400 && i !== 0 && i !== ticks - 1
                    ? timeLabel(at, 86399)
                    : timeLabel(at, w < 320 && span === 86400 ? 86401 : span)}
                </text>
              );
            })}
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
