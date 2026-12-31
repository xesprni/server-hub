import { Paths } from "./monitor/detail/Paths";
import { Trend } from "./monitor/charts/Trend";
import { phrase } from "./locale";
import { AssetText } from "./world";
import { useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useMonitor } from "./hooks/useMonitor";
import { type Snapshot, uptime, risk } from "./telemetry";
import { Usage } from "./monitor/fleet/Machine";
import { series, type Plot } from "./series";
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
  const controls = { axis, cursor, move, expand };
  const plots = new Map(trends.map((t) => [t.label, t]));
  for (const line of lines)
    for (const t of [line.latency, line.loss])
      plots.set(line.name + " " + line.id + " " + t.label, t);
  function plot(item: Plot, prefix = "") {
    const title = prefix + item.label;
    return <Trend key={title} title={title} item={item} controls={controls} />;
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
      <p role="status" className="notice" key={info}>
        {info}
      </p>
      <Paths host={host} lines={lines} plot={plot} />
      <h2>{phrase("资源与网络")}</h2>
      <div className="charts">{trends.map((t) => plot(t))}</div>
      {zoom && plots.has(zoom) && (
        <Dialog title={zoom} close={() => expand("")}>
          <div className="zoom">
            <Trend
              item={plots.get(zoom)!}
              title={zoom}
              controls={controls}
              large
            />
          </div>
        </Dialog>
      )}
    </>
  );
}
