import { lineCode } from "../../presentation/alerts";
import { useState } from "react";
import { phrase, txt } from "../../locale";
import { exceeded, type Snapshot } from "../../telemetry";
import type { Plot, series } from "../../series";
import { Pill } from "../../ui/status";
import { Trend, Legend } from "../charts/Trend";
import { Canvas, type WindowControls } from "../charts/Canvas";
type Lines = ReturnType<typeof series>["lines"];
type Props = { lines: Lines; controls: WindowControls };
export function Compare({
  lines,
  controls,
}: {
  lines: Lines;
  controls: WindowControls;
}) {
  const [hidden, set] = useState<string[]>([]);
  return (
    <div className="chart-card">
      <div className="carrier-card-head flex-wrap">
        <h2 className="section-title">
          {txt("线路延迟对比", "Compare latency")} (ms)
        </h2>
        <div className="chip-group">
          {lines.map((l) => (
            <button
              key={l.id}
              aria-pressed={!hidden.includes(l.id)}
              className={
                "chip-toggle " + (!hidden.includes(l.id) ? "is-active" : "")
              }
              onClick={() =>
                set(
                  hidden.includes(l.id)
                    ? hidden.filter((k) => k !== l.id)
                    : [...hidden, l.id],
                )
              }
            >
              <span
                className="carrier-swatch"
                style={{ background: l.latency.color }}
              />
              {l.name}
            </button>
          ))}
        </div>
      </div>
      <div className="chart-pane">
        <Canvas
          items={lines
            .filter((l) => !hidden.includes(l.id))
            .map((l) => ({ ...l.latency, label: lineCode(l.id) }))}
          controls={controls}
          height={205}
        />
      </div>
    </div>
  );
}
export function Paths({
  lines,
  host,
  controls,
  wide,
  inspect,
}: Props & {
  wide: boolean;
  host: Snapshot;
  inspect: (item: Plot, name: string) => void;
}) {
  return (
    <>
      <div className="section-bar">
        <h2 className="section-title">{phrase("线路质量")}</h2>
        <span className="section-bar-hint">
          {txt(
            "标题显示当前状态，曲线显示所选时段。拖动框选放大。",
            "Current status in header. Drag across a chart to zoom.",
          )}
        </span>
      </div>
      {!lines.length ? (
        <p>{phrase("尚未选择本机允许探测的线路。")}</p>
      ) : (
        <>
          <div
            className={"charts lines carriers-grid " + (wide ? "is-2x2" : "")}
          >
            {lines.map((l) => {
              const s = host.lines?.find((s) => s.source === l.id);
              const missing = !host.online || !s?.at,
                down = s?.ok === false,
                slow = exceeded(s?.ms, l.latency.threshold),
                loss = Number(s?.loss) > 0;
              const view = (t: Plot) => inspect(t, l.name + " · " + t.label);
              return (
                <section
                  key={l.id}
                  className={
                    "carrier-card " +
                    (missing
                      ? ""
                      : down
                        ? "is-outage"
                        : slow || loss
                          ? "is-slow"
                          : "")
                  }
                >
                  <div className="carrier-card-head">
                    <div className="carrier-head-left">
                      <span
                        className="carrier-swatch"
                        style={{ background: l.latency.color }}
                      />
                      <span className="carrier-title">{l.name}</span>
                      {l.latency.threshold != null && (
                        <span className="header-note">
                          {txt("阈值", "Limit")} {l.latency.threshold} ms
                        </span>
                      )}
                      {l.id.toLowerCase() !== l.name.toLowerCase() && (
                        <span className="carrier-code truncate">
                          {lineCode(l.id)}
                        </span>
                      )}
                      <Pill
                        tone={
                          missing
                            ? "missing"
                            : down
                              ? "crit"
                              : slow || loss
                                ? "warn"
                                : "ok"
                        }
                      >
                        {missing
                          ? phrase("缺测")
                          : down
                            ? phrase("中断")
                            : slow
                              ? phrase("偏慢")
                              : loss
                                ? phrase("丢包")
                                : phrase("正常")}
                      </Pill>
                    </div>
                  </div>
                  {[l.latency, l.loss].map((item) => (
                    <Trend
                      key={item.label}
                      prefix={l.name + " · "}
                      item={item}
                      controls={controls}
                      inspect={() => view(item)}
                    />
                  ))}
                </section>
              );
            })}
          </div>
          <Legend />
        </>
      )}
    </>
  );
}
