import { memo, useId } from "react";
import type { Plot } from "../../series";
import { geometry } from "../../chart";
import { missing } from "./model";
export type Box = {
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
export function scale(b: Box) {
  const x = (n: number) =>
    b.left + ((n - b.from) * (b.right - b.left)) / Math.max(1, b.to - b.from);
  const y = (n: number) => b.base - (n * (b.base - b.top)) / b.max;
  return { x, y };
}
export const Trace = memo(function Trace({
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
  const peaks: string[] = [],
    lossPeaks: string[] = [];
  for (const p of points) {
    const at = p.intervals?.[0]?.[0] ?? p.at;
    if (p.peak != null && p.peak !== (p.value ?? null))
      (loss && p.peak === 100 ? lossPeaks : peaks).push(
        "M" + x(at).toFixed(2) + " " + y(p.peak).toFixed(2) + "h.1",
      );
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
          (x(at) - half).toFixed(1) +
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
    } else if (threshold != null && (p.peak ?? p.value) > threshold)
      overflow.push(
        "M" + x(at).toFixed(2) + " " + y(p.peak ?? p.value).toFixed(2) + "h.05",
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
      {threshold != null && single && (
        <path
          className="chart-threshold-line"
          d={"M" + b.left + " " + y(threshold) + "H" + b.right}
        />
      )}
      {lossPeaks.length > 0 && (
        <path
          className="loss-peaks"
          d={lossPeaks.join(" ")}
          stroke="var(--status-crit)"
          strokeLinecap="round"
          strokeWidth={3.5}
        />
      )}
      {peaks.length > 0 && (
        <path
          className="bucket-peaks"
          d={peaks.join(" ")}
          stroke={loss ? "var(--series-loss)" : color}
          strokeLinecap="round"
          strokeWidth={3}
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
              cx={x(last.intervals?.[0]?.[0] ?? last.at)}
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
