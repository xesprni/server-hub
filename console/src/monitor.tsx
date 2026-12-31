import { ButtonLabel } from "./ui/button";
import { lineCode } from "./presentation/alerts";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { StreamNotice } from "./ui/StreamNotice";
import { StatePanel } from "./ui/status";
import { RefreshCw, ZoomOut } from "lucide-react";
import { phrase, txt } from "./locale";
import { Paths, Compare } from "./monitor/detail/Paths";
import { HostHeader } from "./monitor/detail/HostHeader";
import { Trend, Inspector } from "./monitor/charts/Trend";
import { Canvas } from "./monitor/charts/Canvas";
import { Segments } from "./motion/Segments";
import { useCharts } from "./monitor/charts/useCharts";
import { useMonitor } from "./hooks/useMonitor";
import { type Snapshot, bytes } from "./telemetry";
import { Usage } from "./monitor/fleet/Machine";
import { show, series, type Plot } from "./series";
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
function useRangeScroll(range: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const strip = ref.current;
    const active = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!strip || !active) return;
    // Scroll this strip only, on selection or changed geometry. A telemetry
    // refresh must never undo a deliberate pan to the other end of the bar.
    let width = -1,
      content = -1;
    const reveal = () => {
      if (width === strip.clientWidth && content === strip.scrollWidth) return;
      width = strip.clientWidth;
      content = strip.scrollWidth;
      const box = strip.getBoundingClientRect(),
        button = active.getBoundingClientRect();
      if (button.left < box.left)
        strip.scrollLeft -= box.left - button.left + 3;
      else if (button.right > box.right)
        strip.scrollLeft += button.right - box.right + 3;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    observer.observe(active.parentElement!);
    return () => observer.disconnect();
  }, [range]);
  return ref;
}
export function Monitor({
  host,
  children,
  calibrate,
}: {
  host: Snapshot;
  children: ReactNode;
  calibrate?: () => void;
}) {
  const { range, setRange, info, axis, points, reload, feed, error } =
    useMonitor(host.id, host.timeout ?? 180, !!host.at);
  const rangeScroll = useRangeScroll(range);
  const [wide, setWide] = useState(false),
    [compare, overlay] = useState(false),
    [hidden, hide] = useState<string[]>([]),
    [inspection, open] = useState<{ title: string; id: string }>();
  const live = range === "live";
  const { lines, trends } = useMemo(
    () => series(points, host, live),
    [points, host, live],
  );
  const groups = useMemo(() => {
    const plots = [...trends, ...lines.flatMap((l) => [l.latency, l.loss])];
    const groups = new Map<string, Plot[]>(
      plots.map((plot) => [plot.id, [plot]]),
    );
    groups.set("traffic", trends.slice(4, 6));
    if (compare)
      groups.set(
        "compare",
        lines
          .filter((l) => !hidden.includes(l.id))
          .map((l) => ({ ...l.latency, label: lineCode(l.id) })),
      );
    const inspected = inspection && groups.get(inspection.id);
    if (inspected) groups.set("inspector", inspected);
    return groups;
  }, [lines, trends, hidden, compare, inspection]);
  const { controls, clear, reset, linked, toggle, zoomed } = useCharts(
    groups,
    axis,
    live,
    live && !points.length,
  );
  const traffic = controls("traffic");
  const linkHint = linked
    ? txt(
        "按采样时间联动定位和缩放",
        "Sync cursors by sample time and zoom all charts",
      )
    : txt(
        "仅定位和缩放当前图表",
        "Move the cursor and zoom only in the current chart",
      );
  const inspect = (t: Plot, name: string) => {
    clear();
    open({ title: host.id + " · " + name, id: t.id });
  };
  const t = host.traffic;
  const resource = (item: Plot) => (
    <div className="chart-card" key={item.id}>
      <Trend
        controls={controls(item.id)}
        inspect={() => inspect(item, item.label)}
      />
    </div>
  );
  if (error === 403 || error === 401)
    return <StatePanel kind="revoked" retry={() => location.reload()} />;
  return (
    <>
      <div className="detail-header-card">
        <HostHeader host={host} />
        {children}
        <div className="range-bar">
          <div className="range-scroll" ref={rangeScroll}>
            <Segments
              items={ranges}
              value={range}
              choose={(v) => {
                reset();
                setRange(v);
              }}
              label={txt("时间范围", "Time range")}
            />
          </div>
          <div className="range-controls-right">
            <button
              type="button"
              role="switch"
              className="switch chart-link"
              aria-checked={linked}
              aria-description={linkHint}
              title={linkHint}
              onClick={toggle}
            >
              <span className="switch-track" aria-hidden="true" />
              {txt("图表联动", "Chart sync")}
            </button>
            {lines.length > 1 && (
              <button
                className={"chip-toggle " + (compare ? "is-active" : "")}
                aria-pressed={compare}
                onClick={() => {
                  clear("compare");
                  overlay(!compare);
                  hide([]);
                }}
              >
                {txt("四线同图对比", "Compare paths")}
              </button>
            )}
            <button
              className="chip-toggle wide-chart-toggle"
              aria-pressed={wide}
              onClick={() => setWide(!wide)}
            >
              <ButtonLabel
                active={wide}
                idle={txt("切换宽图", "Wider plots")}
                alternate={txt("切回并排", "Side by side")}
              />
            </button>
            <button
              className="btn btn-ghost btn-icon btn-sm"
              aria-label={txt("重置缩放", "Reset zoom")}
              title={txt("重置缩放", "Reset zoom")}
              disabled={!zoomed}
              onClick={reset}
            >
              <ZoomOut />
            </button>
            <button
              className="btn btn-ghost btn-icon btn-sm"
              aria-label={phrase("重新读取趋势")}
              onClick={() => {
                reset();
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
          {compare && (
            <Compare
              lines={lines}
              controls={controls("compare")}
              hidden={hidden}
              set={(ids) => {
                clear();
                hide(ids);
              }}
            />
          )}
          <Paths
            info={info}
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
                  {traffic.items.map((it) => (
                    <span
                      key={it.label}
                      className="header-note mono"
                      style={{ color: it.color }}
                    >
                      {it.label}{" "}
                      {show(traffic.read(it)?.value ?? null, it.unit)}
                    </span>
                  ))}
                </div>
              </div>
              <div className="chart-pane">
                <Canvas controls={traffic} height={195} />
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
          {inspection && groups.has("inspector") && (
            <Inspector
              title={inspection.title}
              range={ranges.find((r) => r.key === range)!.node}
              controls={controls("inspector")}
              close={() => {
                open(undefined);
                clear("inspector");
              }}
            />
          )}
        </>
      )}
    </>
  );
}
