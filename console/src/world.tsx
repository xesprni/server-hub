import { regionName, tagName } from "./monitor/fleet/locations";
import { tone, priority } from "./monitor/fleet/metrics";
import { Pill } from "./ui/status";
import { txt, phrase } from "./locale";
import { useState, useRef, useEffect } from "react";
import { risk, finite, bytes, type Snapshot } from "./telemetry";
// Original schematic coastlines in lon/lat. The markers use the configured
// coordinates directly. No tiles, remote lookup, or browser location.
const land = [
  "-168,66 -150,71 -130,69 -120,72 -92,69 -82,62 -90,55 -80,51 -71,60 -54,51 -64,47 -71,42 -81,31 -80,25 -84,30 -96,28 -96,19 -86,21 -83,11 -77,8 -91,14 -108,22 -119,34 -125,48 -128,55 -141,61 -161,55",
  "-81,9 -73,12 -60,9 -50,1 -35,-7 -42,-23 -57,-36 -67,-54 -73,-53 -75,-34 -80,-16 -82,-4",
  "-73,81 -40,84 -14,76 -24,67 -46,60 -58,69",
  "-17,14 -17,22 -6,35 11,37 18,32 33,31 42,12 51,12 44,1 40,-12 35,-24 20,-35 13,-18 9,-5 8,5 -6,4",
  "-10,36 -9,44 0,44 -4,49 9,54 5,60 22,71 36,68 41,65 66,68 76,74 106,77 115,71 130,71 161,68 179,66 176,59 158,61 154,50 138,55 132,43 121,40 121,26 110,21 105,8 99,16 104,2 90,23 78,8 68,23 55,26 49,16 42,13 34,30 35,38 27,41 23,37 18,45 16,38 11,43 4,43 0,37",
  "112,-22 121,-18 130,-12 137,-15 143,-10 153,-26 149,-37 138,-35 131,-31 115,-35",
  "130,32 141,42 145,44 140,35",
  "94,6 105,-5 114,-8 105,-7",
  "108,2 118,7 116,-4 109,-3",
  "132,-2 151,-6 148,-10 135,-6",
  "166,-46 175,-36 178,-38 169,-46",
  "44,-24 50,-13 50,-21",
  "-9,50 -6,58 1,51",
  "-25,64 -16,67 -13,63",
];
// Keep nearby city buttons usable at tablet and phone widths.
function positions(groups: Map<string, Snapshot[]>, width: number) {
  const pins: {
    x: number;
    y: number;
    left: number;
    top: number;
    name: string;
    rows: Snapshot[];
  }[] = [];
  for (const [name, rows] of [...groups].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const a = rows[0].asset!,
      x = Number(a.lon),
      y = -Number(a.lat),
      unit = 360 / width;
    for (let i = 0; i < 420; i++) {
      const angle = i * 2.4,
        offset = i ? unit * (24 + 8 * Math.sqrt(i)) : 0;
      const left = Math.min(
        180 - 16 * unit,
        Math.max(-180 + 16 * unit, x + Math.cos(angle) * offset),
      );
      const top = Math.min(
        90 - 16 * unit,
        Math.max(-90 + 16 * unit, y + Math.sin(angle) * offset),
      );
      if (
        pins.every((p) => Math.hypot(p.left - left, p.top - top) >= 31 * unit)
      ) {
        pins.push({ x, y, left, top, name, rows });
        break;
      }
    }
  }
  return pins;
}
// Optional operator-specified origin for schematic arcs. Never infer real paths or IPs.
const [lat, lon] = String(import.meta.env.VITE_PROBE_ORIGIN ?? "")
  .split(",")
  .map(Number);
const entry =
  Number.isFinite(lat) &&
  Number.isFinite(lon) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lon) <= 180
    ? { x: lon, y: -lat }
    : null;
export function World({ hosts }: { hosts: Snapshot[] }) {
  const [city, select] = useState("");
  const groups = new Map<string, Snapshot[]>();
  for (const h of hosts) {
    const a = h.asset;
    if (!a?.region || !finite(a.lat) || !finite(a.lon)) continue;
    if (!groups.has(a.region)) groups.set(a.region, []);
    groups.get(a.region)!.push(h);
  }
  const [width, setWidth] = useState(640),
    box = useRef<HTMLDivElement>(null);
  const hasPins = groups.size > 0;
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(200, entry.contentRect.width)),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasPins]);
  const pins = positions(groups, width);
  const chosen = groups.has(city) ? city : "";
  if (!groups.size)
    return <p>{phrase("暂无坐标。请在主机详情中设置地区和经纬度。")}</p>;
  return (
    <section className="map-shell atlas">
      <div className="map-canvas-card">
        <div className="carrier-card-head">
          <h2 className="section-title">
            {txt("全球节点拓扑与地区状态", "Locations and regional health")}
          </h2>
          <span className="header-note">
            {entry
              ? txt("跨网探测示意", "Probe topology")
              : txt("按配置坐标分布", "Configured locations")}
          </span>
        </div>
        <div className="map-stage">
          <div className="map" ref={box}>
            <svg
              className="map-svg"
              viewBox="-180 -90 360 180"
              aria-label={phrase("主机分布示意图")}
            >
              {Array.from({ length: 11 }, (_, i) => (
                <path
                  key={i}
                  d={
                    "M" +
                    (-150 + i * 30) +
                    " -90V90 M-180 " +
                    (-75 + i * 15) +
                    "H180"
                  }
                  fill="none"
                  stroke="var(--map-grid)"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              <g
                transform="scale(1 -1)"
                fill="var(--map-land)"
                stroke="var(--map-land-stroke)"
                strokeWidth=".45"
              >
                {land.map((p, i) => (
                  <polygon key={i} points={p} />
                ))}
              </g>
              {entry && (
                <g fill="none" stroke="var(--map-arc)">
                  {pins.map((p) => (
                    <path
                      key={p.name}
                      d={
                        "M" +
                        entry.x +
                        " " +
                        entry.y +
                        " Q" +
                        (p.x + entry.x) / 2 +
                        " " +
                        Math.max(
                          -88,
                          Math.min(p.y, entry.y) -
                            Math.sqrt(Math.abs(entry.x - p.x)) * 1.5,
                        ) +
                        " " +
                        p.x +
                        " " +
                        p.y
                      }
                      strokeDasharray="4 4"
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                  <circle
                    cx={entry.x}
                    cy={entry.y}
                    r="2"
                    fill="var(--accent)"
                  />
                </g>
              )}
              {pins.map((p) => (
                <line
                  key={p.name}
                  x1={p.x}
                  y1={p.y}
                  x2={p.left}
                  y2={p.top}
                  stroke="var(--ink-tertiary)"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
            {pins.map(({ name, rows, left, top }) => {
              const title =
                regionName(name) + " · " + rows.length + phrase(" 台");
              const worst = rows.reduce((a, b) =>
                priority(a) > priority(b) ? a : b,
              );
              return (
                <button
                  key={name}
                  className={"pin " + tone(worst)}
                  title={title}
                  aria-label={title}
                  aria-pressed={chosen === name}
                  style={{
                    left: (left + 180) / 3.6 + "%",
                    top: (top + 90) / 1.8 + "%",
                  }}
                  onClick={() => select(chosen === name ? "" : name)}
                >
                  {rows.length}
                </button>
              );
            })}
          </div>
        </div>
        <div className="chart-legend">
          <Pill tone="crit">{txt("中断或离线", "Outage or offline")}</Pill>
          <Pill tone="warn">{phrase("需关注")}</Pill>
          <Pill tone="ok">{phrase("正常")}</Pill>
        </div>
      </div>
      <div className="panel">
        <h2 className="section-title">
          {txt("区域与主机", "Regions and hosts")}
        </h2>
        <div className="cities chip-group">
          <button
            className="chip-toggle"
            aria-pressed={!chosen}
            onClick={() => select("")}
          >
            {phrase("全部地区")} {hosts.length}
          </button>
          {[...groups].map(([name, rows]) => (
            <button
              key={name}
              className="chip-toggle"
              aria-pressed={chosen === name}
              onClick={() => select(chosen === name ? "" : name)}
            >
              {regionName(name)} {rows.length}
            </button>
          ))}
        </div>
        <div className="city-hosts">
          {(groups.get(chosen) || hosts).map((h) => (
            <a key={h.id} href={"/monitor/" + h.id}>
              <div className="flex justify-between gap-2">
                <b className="mono truncate">{h.id}</b>
                <Pill tone={tone(h)}>{risk(h)}</Pill>
              </div>
              <span className="header-note">
                {h.asset?.region
                  ? regionName(h.asset.region)
                  : phrase("未定位")}{" "}
                · {tagName(h.grp)} · {bytes(h.traffic?.bytes)}
              </span>
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}
