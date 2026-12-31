import { lineCode } from "../../presentation/alerts";
import { phrase, txt } from "../../locale";
import { exceeded, type Snapshot } from "../../telemetry";
import type { Plot, series } from "../../series";
import { Pill } from "../../ui/status";
import { Trend, Legend } from "../charts/Trend";
import { Canvas } from "../charts/Canvas";
import type { ChartControls, WindowControls } from "../charts/useCharts";
type Lines = ReturnType<typeof series>["lines"];
type Props = { lines: Lines; controls: ChartControls; info: string };
export function Compare({
  lines,
  controls,
  hidden,
  set,
}: {
  lines: Lines;
  controls: WindowControls;
  hidden: string[];
  set: (ids: string[]) => void;
}) {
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
        <Canvas controls={controls} height={205} />
      </div>
    </div>
  );
}
export function Paths({
  info,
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
          {info} ·{" "}
          {txt(
            "悬停、触摸或按 ← → 定位，拖动框选放大。",
            "Hover, tap or use ← → to inspect. Drag to zoom.",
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
                      <span className="carrier-identity">
                        <span
                          className="carrier-swatch"
                          style={{ background: l.latency.color }}
                        />
                        <span className="carrier-title">{l.name}</span>
                        {l.id.toLowerCase() !== l.name.toLowerCase() && (
                          <span className="carrier-code">{lineCode(l.id)}</span>
                        )}
                      </span>
                      {l.latency.threshold != null && (
                        <span className="header-note">
                          {txt("阈值", "Limit")}{" "}
                          <span>{l.latency.threshold}</span> ms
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
                      controls={controls(item.id)}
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
