import { phrase, txt } from "../../locale";
import { timeLabel } from "./model";
import { readingAt } from "../../chart";
import { show, type Plot } from "../../series";
import type { Snapshot } from "../../telemetry";
export function SyncReadout({
  items,
  span,
  cursor,
  info,
  traffic,
}: {
  items: Plot[];
  span: number;
  cursor?: number;
  info: string;
  traffic: Snapshot["traffic"];
}) {
  return (
    <div className="sync-readout-bar">
      <div className="readout-track">
        {cursor == null ? (
          <span role="status" className="header-note">
            {info} ·{" "}
            {txt(
              "悬停、触屏或按 ← → 查看同一时刻",
              "Hover, touch or use ← → to inspect",
            )}
          </span>
        ) : (
          <div className="sync-readout-metrics">
            <strong>{timeLabel(cursor, span, true)}</strong>
            {items.map((item, i) => {
              const p = readingAt(item.points, cursor);
              return (
                <span className="sync-kv" key={i}>
                  <span
                    className="carrier-swatch"
                    style={{ background: item.color }}
                  />
                  <span className="k">{item.label}</span>
                  <span className="v">
                    {p?.outage
                      ? phrase("中断")
                      : p?.value == null
                        ? phrase("缺测")
                        : show(p.value, item.unit)}
                  </span>
                </span>
              );
            })}
          </div>
        )}
      </div>
      {traffic && (
        <div className="header-note cycle-note">
          {phrase("每月")} {traffic.reset} {phrase("日重置（UTC），已记录")}{" "}
          {traffic.days} {phrase("天")}
        </div>
      )}
    </div>
  );
}
