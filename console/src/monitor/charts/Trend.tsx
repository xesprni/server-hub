import { Expand, X } from "lucide-react";
import { useMemo } from "react";
import { show, type Plot } from "../../series";
import { Dialog } from "../../ui/controls";
import { phrase, txt } from "../../locale";
import { readingAt } from "../../chart";
import { format } from "../../telemetry";
import { missing, stats, timeLabel } from "./model";
import { Canvas, type WindowControls } from "./Canvas";

function magnitude(unit: string, peak: number | null) {
  if (!unit.startsWith("B")) return { unit: unit.trim(), factor: 1 };
  const i = Math.max(
    0,
    Math.min(5, Math.floor(Math.log10(Math.max(1, peak ?? 0)) / 3)),
  );
  return {
    unit: ["B", "KB", "MB", "GB", "TB", "PB"][i] + (unit === "B/s" ? "/s" : ""),
    factor: 1000 ** i,
  };
}
export function Stats({
  item,
  large = false,
}: {
  item: Plot;
  large?: boolean;
}) {
  const { min, peak, mean, p95 } = useMemo(() => stats(item.points), [item]);
  const { factor } = magnitude(item.unit, peak);
  const fmt = (n: number | null) =>
    n == null
      ? "—"
      : large
        ? show(n, item.unit)
        : n / factor >= 1e4
          ? (n / factor).toPrecision(3)
          : format(n / factor);
  return (
    <div className={"chart-stats-strip " + (large ? "inspector-stats" : "")}>
      {large && (
        <span>
          {txt("最低", "Min")} <strong>{fmt(min)}</strong>
        </span>
      )}
      <span>
        {txt("峰值", "Peak")} <strong>{fmt(peak)}</strong>
      </span>
      <span>
        P95 <strong>{fmt(p95)}</strong>
      </span>
      <span>
        {txt("均值", "Mean")} <strong>{fmt(mean)}</strong>
      </span>
    </div>
  );
}
export function Trend({
  item,
  controls,
  inspect,
  prefix = "",
}: {
  item: Plot;
  controls: WindowControls;
  inspect: () => void;
  prefix?: string;
}) {
  const point = readingAt(item.points, controls.cursor),
    title = phrase("放大") + prefix + item.label;
  const unit = useMemo(
    () =>
      magnitude(
        item.unit,
        item.points.reduce((n, p) => Math.max(n, p.peak ?? 0, p.value ?? 0), 0),
      ).unit,
    [item],
  );
  const label = item.label + (unit ? " (" + unit + ")" : "");
  return (
    <div className="chart-pane plot">
      <div className="chart-pane-top">
        <span className="chart-pane-label" title={label}>
          {label}
        </span>
        <div className="chart-pane-val-group">
          <span
            title={show(point?.value ?? null, item.unit)}
            className={
              "chart-pane-value " +
              (point?.outage
                ? "crit"
                : Number(point?.value) > (item.threshold ?? Infinity)
                  ? "warn"
                  : "")
            }
          >
            {show(point?.value ?? null, item.unit)}
          </span>
          <button
            className="btn btn-icon btn-sm btn-ghost"
            title={title}
            aria-label={title}
            onClick={inspect}
          >
            <Expand />
          </button>
        </div>
      </div>
      <Stats item={item} />
      <Canvas
        items={[item]}
        controls={controls}
        height={item.loss ? 88 : 118}
      />
    </div>
  );
}
export function Legend({
  threshold,
  item,
  controls,
}: {
  threshold?: number;
  item?: Plot;
  controls?: WindowControls;
}) {
  const level = item?.threshold ?? threshold;
  const bands = useMemo(
    () =>
      item && controls
        ? missing(
            item.points,
            controls.axis[0],
            controls.axis[1],
            controls.live,
          )
        : undefined,
    [item, controls?.axis, controls?.live],
  );
  const hasOutage = !bands || bands.some((b) => b.outage);
  const hasGap = hasOutage || bands?.some((b) => !b.outage);
  const hasZero =
    !item || (item.loss && item.points.some((p) => p.value === 0));
  return (
    <div className="chart-legend">
      <span className="legend-item">
        <span
          className="legend-swatch-line"
          style={{
            background: item?.loss
              ? "var(--series-loss)"
              : (item?.color ?? "var(--series-latency)"),
          }}
        />
        {item?.loss
          ? txt("部分丢包", "Partial loss")
          : txt("有效读数", "Reading")}
      </span>
      {hasZero && (
        <span className="legend-item">
          <span className="legend-swatch-zero" />
          {txt("0% 正常采样", "0% loss")}
        </span>
      )}
      {hasGap && (
        <span className="legend-item">
          <span className="legend-swatch-gap" />
          {txt("历史断点 / 缺测", "Missing data")}
        </span>
      )}
      {hasOutage && (
        <span className="legend-item">
          <span className="legend-swatch-outage" />
          {txt("100% 丢包中断", "100% outage")}
        </span>
      )}
      {level != null && (
        <span className="legend-item">
          <span className="legend-swatch-threshold" />
          {txt("警戒阈值", "Threshold")} {level}
          {item?.unit ?? " ms"}
        </span>
      )}
    </div>
  );
}
function HistoryNote({
  item,
  from,
  to,
}: {
  item: Plot;
  from: number;
  to: number;
}) {
  const samples = item.points.filter((p) => p.coverage != null);
  const seconds = samples.reduce(
    (n, p) =>
      n +
      Math.max(0, Math.min(to, p.at + (p.gap ?? 0)) - Math.max(from, p.at)) *
        p.coverage!,
    0,
  );
  const legacy = item.points.some((p) => p.legacy);
  const outages = item.points.reduce(
    (acc, p) => acc + (p.outageCount ?? Number(p.outage === true)),
    0,
  );
  return (
    <p className="header-note">
      {outages > 0 && (
        <span>
          {txt("含中断的采集窗口", "Windows with outages")} {outages} ·{" "}
        </span>
      )}
      {samples.length > 0 && (
        <span>
          {txt("来源窗口覆盖率", "Source window coverage")}{" "}
          {Number(((100 * seconds) / Math.max(1, to - from)).toFixed(2))}%
          ·{" "}
        </span>
      )}
      {txt(
        "曲线为窗口均值，圆点标出更高峰值。P95 按窗口均值计算。",
        "Window means with higher peaks marked. P95 uses window means.",
      )}
      {legacy &&
        txt(
          " 部分旧记录只保留了主指标或末次读数，缺失统计不推算。",
          " Some old records lack interval statistics. No values inferred.",
        )}
    </p>
  );
}
export function Inspector({
  title,
  item,
  controls,
  close,
  range,
}: {
  title: string;
  item: Plot;
  controls: WindowControls;
  close: () => void;
  range: string;
}) {
  const [from, to] = controls.axis;
  return (
    <Dialog title={title} close={close}>
      <div className="inspector">
        <div className="section-bar">
          <div>
            <h2 className="section-title">{title}</h2>
            <p className="header-note">
              {range} · {timeLabel(from, to - from, true)} –{" "}
              {timeLabel(to, to - from, true)}
            </p>
          </div>
          <button
            className="btn btn-icon btn-ghost"
            data-dismiss
            aria-label={phrase("关闭放大")}
            onClick={close}
          >
            <X />
          </button>
        </div>
        <Stats item={item} large />
        {!controls.live && <HistoryNote item={item} from={from} to={to} />}
        <Canvas items={[item]} controls={controls} height={290} inspector />
        <Legend item={item} controls={controls} />
        <footer className="actions justify-end">
          <button className="btn btn-secondary" data-dismiss onClick={close}>
            {phrase("关闭")}
          </button>
        </footer>
      </div>
    </Dialog>
  );
}
