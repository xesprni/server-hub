import { lineCode } from "./presentation/alerts";
import { useMemo, useState, type ReactNode } from "react";
import { StreamNotice } from "./ui/StreamNotice";
import { StatePanel } from "./ui/status";
import { RefreshCw } from "lucide-react";
import { phrase, txt } from "./locale";
import { Paths, Compare } from "./monitor/detail/Paths";
import { HostHeader } from "./monitor/detail/HostHeader";
import { Trend, Inspector } from "./monitor/charts/Trend";
import { Canvas } from "./monitor/charts/Canvas";
import { Segments } from "./motion/Segments";
import { SyncReadout } from "./monitor/charts/SyncReadout";
import { useMonitor } from "./hooks/useMonitor";
import { type Snapshot, bytes } from "./telemetry";
import { Usage } from "./monitor/fleet/Machine";
import { show, series, type Plot } from "./series";
import { readingAt } from "./chart";
const ranges = [
  ["live", phrase("实时")],
  ["1", phrase("1 小时")],
  ["6", phrase("6 小时")],
  ["24", phrase("24 小时")],
  ["168", phrase("7 天")],
  ["744", phrase("31 天")],
  ["2160", phrase("90 天")],
  ["8760", phrase("一年")],
].map(([key, node]) => ({ key, node }));
export function Monitor({
  host,
  fleet,
  children,
  calibrate,
}: {
  host: Snapshot;
  fleet: Snapshot[];
  children: ReactNode;
  calibrate?: () => void;
}) {
  const { range, setRange, info, axis, points, reload, feed, error } =
    useMonitor(host.id, host.timeout ?? 180, !!host.at);
  const [cursor, move] = useState<number>(),
    [wide, setWide] = useState(false),
    [compare, overlay] = useState(false),
    [window, setWindow] = useState<number[]>(),
    [inspection, open] = useState<{ title: string; index: number }>();
  const live = range === "live";
  const { lines, trends, times } = useMemo(() => {
    const { lines, trends } = series(points, host, live);
    const times = new Set<number>();
    for (const t of [...trends, ...lines.flatMap((l) => [l.latency, l.loss])]) {
      if (window)
        t.points = t.points.filter(
          (p) => p.at >= window[0] && p.at <= window[1],
        );
      for (const p of t.points) times.add(p.at);
    }
    return { lines, trends, times: [...times].sort((a, b) => a - b) };
  }, [points, host, window, live]);
  const controls = {
    axis: window ?? axis,
    times,
    live,
    waiting: live && !points.length,
    cursor,
    move,
    zoom: (a: number, b: number) => setWindow([a, b]),
  };
  const plots = [...trends, ...lines.flatMap((l) => [l.latency, l.loss])];
  const inspect = (t: Plot, name: string) => {
    move(undefined);
    open({ title: host.id + " · " + name, index: plots.indexOf(t) });
  };
  const t = host.traffic;
  const resource = (item: Plot) => (
    <div className="chart-card" key={item.label}>
      <Trend
        item={item}
        controls={controls}
        inspect={() => inspect(item, item.label)}
      />
    </div>
  );
  if (error === 403 || error === 401)
    return <StatePanel kind="revoked" retry={() => location.reload()} />;
  return (
    <>
      <div className="detail-header-card">
        <HostHeader host={host} fleet={fleet} />
        {children}
        <div className="range-bar">
          <div className="range-scroll">
            <Segments
              items={ranges}
              value={range}
              choose={(v) => {
                setWindow(undefined);
                move(undefined);
                setRange(v);
              }}
              label={txt("时间范围", "Time range")}
            />
          </div>
          <div className="range-controls-right">
            {window && (
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => setWindow(undefined)}
              >
                {txt("重置缩放", "Reset zoom")}
              </button>
            )}
            {lines.length > 1 && (
              <button
                className={"chip-toggle " + (compare ? "is-active" : "")}
                aria-pressed={compare}
                onClick={() => overlay(!compare)}
              >
                {txt("四线同图对比", "Compare paths")}
              </button>
            )}
            <button
              className="chip-toggle rail-expanded-only"
              aria-pressed={wide}
              onClick={() => setWide(!wide)}
            >
              {wide
                ? txt("切回并排", "Side by side")
                : txt("切换宽图", "Wider plots")}
            </button>
            <button
              className="btn btn-ghost btn-icon btn-sm"
              aria-label={phrase("重新读取趋势")}
              onClick={() => {
                setWindow(undefined);
                reload();
              }}
            >
              <RefreshCw />
            </button>
          </div>
        </div>
      </div>
      <StreamNotice feed={feed} />
      {error != null ? (
        <StatePanel kind="error" code={error} retry={reload} />
      ) : (
        <>
          <SyncReadout
            cursor={cursor}
            info={info}
            span={axis[1] - axis[0]}
            items={[
              ...lines.map((l) => ({
                ...l.latency,
                label: lineCode(l.id),
              })),
              ...trends.slice(0, 2),
            ]}
          />
          {compare && <Compare lines={lines} controls={controls} />}
          <Paths
            lines={lines}
            controls={controls}
            host={host}
            wide={wide}
            inspect={inspect}
          />
          <div className="section-bar">
            <h2 className="section-title">
              {txt("资源与负载趋势", "Resource trends")}
            </h2>
          </div>
          <div className="resources-grid">
            {trends.slice(0, 4).map(resource)}
          </div>
          <div className="section-bar">
            <h2 className="section-title">
              {txt("实时双向流量与月度限额", "Throughput and host quota")}
            </h2>
          </div>
          <div className="traffic-quota-grid">
            <section className="chart-card">
              <div className="carrier-card-head">
                {txt("下载与上传", "Download and upload")}
                <div className="chip-group">
                  {trends.slice(4, 6).map((it) => (
                    <span
                      key={it.label}
                      className="header-note mono"
                      style={{ color: it.color }}
                    >
                      {it.label}{" "}
                      {show(
                        readingAt(it.points, cursor)?.value ?? null,
                        it.unit,
                      )}
                    </span>
                  ))}
                </div>
              </div>
              <div className="chart-pane">
                <Canvas
                  items={trends.slice(4, 6)}
                  controls={controls}
                  height={195}
                />
              </div>
            </section>
            <section className="panel flex flex-col gap-3">
              <Usage h={host} />
              {t && (
                <div className="header-note">
                  {phrase("每月")} {t.reset} {phrase("日重置（UTC），已记录")}{" "}
                  {t.days} {phrase("天")}
                </div>
              )}
              <div className="header-note">
                {txt("本期校正", "Adjustment")} {bytes(t?.adjust)}
              </div>
              <p className="header-note">
                {txt(
                  "按 UTC 统计服务器网络收发，与订阅用量分开。",
                  "UTC host traffic, independent of subscriptions.",
                )}
              </p>
              {calibrate && (
                <button
                  className="btn btn-secondary mt-auto"
                  onClick={calibrate}
                >
                  {txt("校正与限额", "Adjust quota")}
                </button>
              )}
            </section>
          </div>
          <div className="section-bar">
            <h2 className="section-title">
              {txt(
                "磁盘 I/O、负载与系统指标",
                "Disk I/O, load and system metrics",
              )}
            </h2>
          </div>
          <div className="resources-grid">{trends.slice(6).map(resource)}</div>
          {inspection && plots[inspection.index] && (
            <Inspector
              item={plots[inspection.index]}
              title={inspection.title}
              range={ranges.find((r) => r.key === range)!.node}
              controls={controls}
              close={() => {
                open(undefined);
                move(undefined);
              }}
            />
          )}
        </>
      )}
    </>
  );
}
