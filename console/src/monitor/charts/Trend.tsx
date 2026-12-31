import { useMemo } from "react";
import { Expand, X } from "lucide-react";
import { phrase, english } from "../../locale";
import { geometry, readingAt } from "../../chart";
import { show, type Plot } from "../../series";

export type WindowControls = {
  axis: number[];
  cursor?: number;
  move: (value?: number) => void;
  expand: (title: string) => void;
};
export function Trend({
  item,
  title,
  controls,
  large = false,
}: {
  item: Plot;
  title: string;
  controls: WindowControls;
  large?: boolean;
}) {
  const {
      axis: [from, to],
      cursor,
      move,
      expand,
    } = controls,
    span = to - from;
  const { label, points, unit, color } = item;
  const { x, y, peak, path, dots } = useMemo(
    () => geometry(points, from, to, unit === "%" ? 100 : undefined),
    [points, from, to, unit],
  );
  const current = readingAt(points, cursor);
  const date = (v: number, timestamp = false) =>
    new Date(v * 1000).toLocaleString(english ? "en-GB" : "zh-CN", {
      ...(span > 180 * 86400 ? { year: "2-digit" } : {}),
      ...(span >= 86400 || timestamp
        ? { month: "numeric", day: "numeric" }
        : {}),
      ...(span < 86400 || timestamp
        ? { hour: "2-digit", minute: "2-digit", hour12: false }
        : {}),
    });
  return (
    <button
      type="button"
      className="plot"
      aria-label={large ? phrase("关闭放大") : phrase("放大") + title}
      onClick={() => {
        move();
        expand(large ? "" : title);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          move();
          return;
        }
        if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
        e.preventDefault();
        const next =
          e.key === "ArrowRight"
            ? points.find((p) => p.at > (cursor ?? -1))
            : points
                .slice()
                .reverse()
                .find((p) => p.at < (cursor ?? Infinity));
        if (next) move(next.at);
      }}
      onPointerMove={(e) => {
        const r = e.currentTarget
          .querySelector("svg.graph")
          ?.getBoundingClientRect();
        if (r?.width)
          move(
            Math.min(
              to,
              Math.max(from, from + (span * (e.clientX - r.left)) / r.width),
            ),
          );
      }}
      onPointerLeave={() => move()}
      onBlur={() => move()}
    >
      <span>
        {large ? title : label}
        <b>{show(current?.value ?? null, unit)}</b>
        {large ? <X /> : <Expand />}
      </span>
      <svg
        className="graph"
        viewBox="0 0 600 120"
        preserveAspectRatio="none"
        aria-label={title + phrase("趋势")}
      >
        {[10, 60, 110].map((v) => (
          <path
            key={v}
            d={"M0 " + v + "H600"}
            stroke="currentColor"
            opacity=".12"
            strokeDasharray={v === 110 ? "" : "5 5"}
          />
        ))}
        <path
          className="wave"
          d={path}
          fill="none"
          stroke={color}
          strokeWidth="1.65"
          vectorEffect="non-scaling-stroke"
        />
        {dots.map((d, i) => (
          <circle key={i} cx={d.x} cy={d.y} r="3.4" fill={color} />
        ))}
        {cursor != null && (
          <>
            <path
              d={"M" + x(cursor) + " 0v120"}
              stroke="currentColor"
              vectorEffect="non-scaling-stroke"
              opacity=".55"
            />
            {current?.value != null && (
              <circle
                cx={x(current.at)}
                cy={y(current.value)}
                r="5"
                stroke={color}
                fill="var(--paper)"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </>
        )}
      </svg>
      {!path && <em>{phrase("暂无读数")}</em>}
      <small>
        <span>{date(from)}</span>
        <strong>
          {cursor != null
            ? date(cursor, true)
            : path
              ? phrase("峰值 ") + show(peak, unit)
              : ""}
        </strong>
        <span>{date(to)}</span>
      </small>
    </button>
  );
}
