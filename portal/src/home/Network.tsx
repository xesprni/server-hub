import { useId } from "react";
import { useI18n } from "../i18n";
import type { Offer } from "../client/types";
export const hubs = [
  { code: "HKG", x: 445, y: 119, dx: 8, dy: 18 },
  { code: "TYO", x: 517, y: 83, dx: 8, dy: -2 },
  { code: "SIN", x: 414, y: 162, dx: -35, dy: 11 },
  { code: "SJC", x: 80, y: 95, dx: -14, dy: 20 },
  { code: "FRA", x: 318, y: 80, dx: 6, dy: 18 },
  { code: "LHR", x: 282, y: 70, dx: -30, dy: -12 },
];
export function coverage(rows: Offer[], code: string) {
  return rows.filter((p) =>
    p.regions
      .toUpperCase()
      .split(/[\s,，、·/]+/)
      .includes(code),
  ).length;
}
export function Network({
  selected = "HKG",
  large = false,
}: {
  selected?: string;
  large?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const active = hubs.find((h) => h.code === selected)!;
  return (
    <svg
      className={"network" + (large ? " wide" : "")}
      role="img"
      aria-label={t("topology")}
      viewBox="0 0 600 200"
      direction="ltr"
    >
      <defs>
        <radialGradient id={id}>
          <stop stopColor="currentColor" stopOpacity=".36" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g fill="none" stroke="currentColor" opacity=".09" strokeWidth=".65">
        {[35, 76, 117, 158].map((y) => (
          <path key={y} d={"M20 " + y + "Q300 " + (y - 26) + " 580 " + y} />
        ))}
        {[95, 195, 300, 405, 505].map((x) => (
          <path
            key={x}
            d={"M" + x + " 14 Q" + (x + (x - 300) * 0.14) + " 94 " + x + " 186"}
          />
        ))}
      </g>
      <g fill="none" stroke="currentColor" strokeWidth="1">
        {hubs
          .filter((h) => h !== active)
          .map((h, i) => {
            const mx = (h.x + active.x) / 2;
            const my =
              Math.min(h.y, active.y) -
              Math.min(77, 26 + Math.abs(h.x - active.x) * 0.2);
            const d =
              "M" +
              active.x +
              " " +
              active.y +
              " Q" +
              mx +
              " " +
              my +
              " " +
              h.x +
              " " +
              h.y;
            return (
              <g key={h.code}>
                <path d={d} opacity=".22" />
                <path
                  d={d}
                  pathLength="200"
                  className="pulse"
                  strokeDasharray="4 11"
                  strokeLinecap="round"
                  style={{ animationDelay: -i + "s" }}
                />
              </g>
            );
          })}
      </g>
      <circle cx={active.x} cy={active.y} r="22" fill={"url(#" + id + ")"} />
      {hubs.map((h) => (
        <g key={h.code}>
          <circle
            cx={h.x}
            cy={h.y}
            r={h === active ? 4 : 2.5}
            fill="currentColor"
          />
          <text
            x={h.x + h.dx}
            y={h.y + h.dy}
            fill={h === active ? "var(--network-ink)" : "var(--network-text)"}
            fontWeight={h === active ? "700" : "500"}
          >
            {h.code}
          </text>
        </g>
      ))}
    </svg>
  );
}
