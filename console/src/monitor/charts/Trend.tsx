import { Expand, X } from "lucide-react";
import { useMemo } from "react";
import { show, type Plot } from "../../series";
import { Dialog } from "../../ui/controls";
import { phrase, txt } from "../../locale";
import { readingAt } from "../../chart";
import { format } from "../../telemetry";
import { stats } from "./model";
import { Canvas, type WindowControls } from "./Canvas";
export function Stats({
  item,
  large = false,
}: {
  item: Plot;
  large?: boolean;
}) {
  const { min, peak, mean, p95 } = useMemo(() => stats(item.points), [item]);
  const fmt = (n: number | null) =>
    large
      ? show(n, item.unit)
      : item.unit.startsWith("B")
        ? show(n, item.unit)
        : format(n, item.unit === "%" ? "%" : "");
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
export function ZoomButton({
  title,
  open,
}: {
  title: string;
  open: () => void;
}) {
  return (
    <button
      className="btn btn-icon btn-sm btn-ghost"
      aria-label={phrase("放大") + title}
      onClick={open}
    >
      <Expand />
    </button>
  );
}
export function Trend({
  item,
  controls,
  inspect,
}: {
  item: Plot;
  controls: WindowControls;
  inspect: () => void;
}) {
  const point = readingAt(item.points, controls.cursor);
  return (
    <div className="chart-pane plot">
      <div className="chart-pane-top">
        <span className="chart-pane-label">
          {item.label}
          {item.unit === " ms" ? " (ms)" : ""}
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
          <ZoomButton title={item.label} open={inspect} />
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
  color,
}: {
  threshold?: number;
  color?: string;
}) {
  return (
    <div className="chart-legend">
      <span className="legend-item">
        <span
          className="legend-swatch-line"
          style={{ background: color ?? "var(--series-latency)" }}
        />
        {txt("有效读数", "Reading")}
      </span>
      <span className="legend-item">
        <span className="legend-swatch-zero" />
        {txt("0% 正常采样", "0% loss")}
      </span>
      <span className="legend-item">
        <span className="legend-swatch-gap" />
        {txt("历史断点 / 缺测", "Missing data")}
      </span>
      <span className="legend-item">
        <span className="legend-swatch-outage" />
        {txt("100% 丢包中断", "100% outage")}
      </span>
      {threshold && (
        <span className="legend-item">
          <span className="legend-swatch-threshold" />
          {txt("警戒阈值", "Threshold")} {threshold}
          {threshold === 150 ? " ms" : "%"}
        </span>
      )}
    </div>
  );
}
export function Inspector({
  title,
  item,
  controls,
  close,
}: {
  title: string;
  item: Plot;
  controls: WindowControls;
  close: () => void;
}) {
  return (
    <Dialog title={title} close={close}>
      <div className="inspector">
        <div className="section-bar">
          <h2 className="section-title">{title}</h2>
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
        <Canvas items={[item]} height={290} controls={controls} />
        <Legend
          threshold={item.threshold}
          color={item.loss ? "var(--series-loss)" : item.color}
        />
      </div>
    </Dialog>
  );
}
