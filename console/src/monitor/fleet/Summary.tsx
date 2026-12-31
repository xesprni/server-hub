import { OperationsPulse } from "./OperationsPulse";
import { ArrowUp, ArrowDown } from "lucide-react";
import { phrase, txt } from "../../locale";
import { type Snapshot, risk } from "../../telemetry";
import { flags, triage, tone, priority, spend } from "./metrics";
import type { useFleet } from "./useFleet";
export function Summary({ state: s }: { state: ReturnType<typeof useFleet> }) {
  const { all, online, affected, sum } = s;
  const kpis = [
    [phrase("需关注"), affected.length + " " + phrase("台")],
    [phrase("在线 / 总数"), online.length + " / " + all.length],
    [phrase("本期总流量"), sum("bytes")],
    [phrase("实时下载"), sum("rx"), ArrowDown],
    [phrase("实时上传"), sum("tx"), ArrowUp],
    [txt("月均费用", "Est. monthly"), spend(all)],
  ] as const;
  return (
    <section className="command-strip">
      <div className="command-strip-top">
        <div className="fleet-kpi-row">
          {kpis.map(([k, v, Icon], i) => (
            <div key={k} className="fleet-kpi">
              <span className="fleet-kpi-label">{k}</span>
              <span
                className={
                  "fleet-kpi-val " + (!i && affected.length ? "crit" : "")
                }
              >
                {Icon && (
                  <Icon
                    size={14}
                    color={i === 3 ? "var(--metric-rx)" : "var(--metric-tx)"}
                  />
                )}
                {v}
              </span>
            </div>
          ))}
        </div>
        <div className="chip-group">
          {Object.entries(triage).map(([key, label]) => (
            <button
              key={key}
              className={"chip-toggle " + (s.filter === key ? "is-active" : "")}
              aria-pressed={s.filter === key}
              onClick={() => s.select(key)}
            >
              {label}{" "}
              <span className="chip-count">
                {all.filter(flags[key as keyof typeof flags]).length}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="node-matrix-wrap">
        <OperationsPulse hosts={all} />
        <span className="node-matrix-label">
          {all.length} {txt("节点健康矩阵", "node health matrix")}
        </span>
        <div className="node-matrix">
          {[...all]
            .sort((a, b) => priority(b) - priority(a))
            .map((h: Snapshot) => (
              <a
                key={h.id}
                href={"/monitor/" + h.id}
                title={h.id + " · " + risk(h)}
                aria-label={h.id + " " + risk(h)}
                className={"matrix-cell " + tone(h)}
              />
            ))}
        </div>
        <span className="node-matrix-label rail-expanded-only">
          {txt("点击色块定位主机", "Open a host")}
        </span>
      </div>
    </section>
  );
}
