import { english, phrase } from "./locale";
import { AssetText } from "./world";
import { useMemo, useState } from "react";
import { Expand, X, RefreshCw } from "lucide-react";
import { useMonitor } from "./hooks/useMonitor";
import { type Snapshot, uptime, risk } from "./telemetry";
import { Usage } from "./overview";
import { series, type Plot, show } from "./series";
import { Dialog } from "./ui/controls";
const ranges = [
  ["live", phrase("实时")],
  ["1", phrase("1 小时")],
  ["6", phrase("6 小时")],
  ["24", phrase("24 小时")],
  ["168", phrase("7 天")],
  ["744", phrase("31 天")],
  ["2160", phrase("90 天")],
  ["8760", phrase("一年")],
];
export function Monitor({ host }: { host: Snapshot }) {
  const { range, setRange, info, axis, points, reload } = useMonitor(host.id);
  const { lines, trends } = useMemo(
    () => series(points, host, range === "live"),
    [points, host, range],
  );
  const [zoom, expand] = useState(""),
    [cursor, move] = useState<number>();
  const [from, to] = axis,
    span = to - from;
  const stamp = (n: number) =>
    new Date(n * 1000).toLocaleString(
      [],
      span >= 86400
        ? { month: "numeric", day: "numeric" }
        : { hour: "2-digit", minute: "2-digit" },
    );
  const plots = new Map<string, Plot>();
  function plot(item: Plot, prefix = "", large = false) {
    const { label, points: data, unit, color } = item;
    const key = prefix + label;
    plots.set(key, item);
    const peak = data.reduce((n, p) => Math.max(n, p.value ?? 0), 0),
      top = unit === "%" ? 100 : Math.max(peak, 1);
    const x = (n: number) => (400 * (n - from)) / span;
    let path = "";
    const dots = [];
    let current = data.at(-1);
    if (cursor != null) {
      current = data.find(
        (s, i) =>
          s.at <= cursor &&
          s.at + (s.gap || 300) > cursor &&
          (data[i + 1]?.at ?? Infinity) > cursor,
      );
    }
    for (const [i, s] of data.entries()) {
      if (s.value == null) continue;
      const prev = data[i - 1],
        next = data[i + 1],
        y = 96 - (92 * s.value) / top;
      const linked =
        prev?.value != null && s.at - prev.at <= 1.6 * (prev.gap || 300);
      path += (linked ? "L" : "M") + x(s.at).toFixed(2) + "," + y.toFixed(2);
      if (
        !linked &&
        (next?.value == null || next.at - s.at > 1.6 * (s.gap || 300))
      )
        dots.push(<circle key={i} cx={x(s.at)} cy={y} r="2.6" fill={color} />);
    }
    return (
      <button
        type="button"
        className="plot"
        key={key}
        aria-label={large ? phrase("关闭放大") : phrase("放大") + key}
        onClick={() => expand(large ? "" : key)}
        onPointerMove={(e) => {
          const r = e.currentTarget
            .querySelector("svg.graph")
            ?.getBoundingClientRect();
          if (r)
            move(
              Math.min(
                to,
                Math.max(from, from + (span * (e.clientX - r.left)) / r.width),
              ),
            );
        }}
        onPointerLeave={() => move(undefined)}
      >
        <span>
          {large ? key : label}
          <b>{show(current?.value ?? null, unit)}</b>
          {large ? <X /> : <Expand />}
        </span>
        <svg
          className="graph"
          viewBox="0 0 400 100"
          preserveAspectRatio="none"
          aria-label={key + phrase("趋势")}
        >
          {[4, 50, 96].map((y) => (
            <path
              key={y}
              d={"M0 " + y + "H400"}
              stroke="currentColor"
              opacity=".11"
              strokeDasharray={y === 96 ? "" : "4 4"}
            />
          ))}
          <path
            d={path}
            fill="none"
            stroke={color}
            strokeWidth="1.65"
            vectorEffect="non-scaling-stroke"
          />
          {dots}
          {cursor != null && (
            <path
              d={"M" + x(cursor) + " 0v100"}
              stroke="currentColor"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {!path && <em>{phrase("暂无读数")}</em>}
        <small>
          <span>{stamp(from)}</span>
          <strong>
            {cursor != null
              ? new Date(cursor * 1000).toLocaleTimeString()
              : path
                ? phrase("峰值 ") + show(peak, unit)
                : ""}
          </strong>
          <span>{stamp(to)}</span>
        </small>
      </button>
    );
  }
  const t = host.traffic;
  return (
    <>
      <div className="machine-meta">
        <b className={risk(host) !== phrase("正常") ? "hot" : ""}>
          {risk(host)}
        </b>
        <span>{host.grp}</span>
        <span>{uptime(host.uptime)}</span>
        <Usage h={host} />
        {t && (
          <small>
            {phrase("每月")}
            {t.reset}
            {phrase("日重置（UTC），已记录")}
            {t.days}
            {phrase("天")}
          </small>
        )}
      </div>
      <AssetText asset={host.asset} />
      <div className="modes range">
        {ranges.map(([value, label]) => (
          <button
            key={value}
            onClick={() => {
              setRange(value);
              move(undefined);
            }}
            aria-pressed={range === value}
          >
            {label}
          </button>
        ))}
        <button aria-label={phrase("重新读取趋势")} onClick={reload}>
          <RefreshCw size={15} />
        </button>
      </div>
      <p role="status">{info}</p>
      <h2>
        {phrase("线路质量")}
        <small>
          {english
            ? "Current status beside each path. Charts show the selected period."
            : "标题旁为当前状态，曲线显示所选时段。"}
        </small>
      </h2>
      {!lines.length && <p>{phrase("尚未选择本机允许探测的线路。")}</p>}
      <div className="charts lines">
        {lines.map((l) => {
          const current = host.lines?.find((x) => x.source === l.id);
          const state =
            !host.online || !current?.at
              ? phrase("缺测")
              : current.ok === false
                ? phrase("中断")
                : Number(current.ms) >= 180
                  ? phrase("偏慢")
                  : Number(current.loss) > 0
                    ? phrase("丢包")
                    : "";

          return (
            <section key={l.id}>
              <div className="line-title">
                {l.name}{" "}
                <small>
                  {["ct", "cu", "cm", "bgp", l.name].includes(l.id) ? "" : l.id}
                </small>
                <b className="hot" title={phrase("最近上报")}>
                  {state}
                </b>
              </div>
              {plot(l.latency, l.name + " " + l.id + " ")}
              {plot(l.loss, l.name + " " + l.id + " ")}
            </section>
          );
        })}
      </div>
      <h2>{phrase("资源与网络")}</h2>
      <div className="charts">{trends.map((t) => plot(t))}</div>
      {zoom && plots.has(zoom) && (
        <Dialog title={zoom} close={() => expand("")}>
          <div className="zoom">
            {plot(
              plots.get(zoom)!,
              zoom.slice(0, -plots.get(zoom)!.label.length),
              true,
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
