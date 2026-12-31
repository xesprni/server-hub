import { txt, phrase } from "../locale";
import type { Host } from "../models";
import { Pill } from "../ui/status";
export function Capabilities({ h }: { h: Host }) {
  const caps = [...new Set([...h.caps, ...h.policy])];
  return (
    <div className="ops-grid">
      <section className="panel">
        <h2 className="section-title">
          {txt("已授权与已启用能力", "Host capabilities")}
        </h2>
        <div className="cap-row">
          <h3>{phrase("本地上限")}</h3>
          {caps.length
            ? caps.map((k) => (
                <span className="meta-chip" key={k}>
                  {k}
                </span>
              ))
            : phrase("尚未注册")}
        </div>
        <div className="cap-row">
          <h3>{phrase("已开启")}</h3>
          {h.policy.length
            ? h.policy
                .filter((k) => h.caps.includes(k))
                .map((k) => (
                  <Pill key={k} tone="ok">
                    {k}
                  </Pill>
                ))
            : phrase("无")}
        </div>
      </section>
      <section className="panel">
        <h2 className="section-title">
          {txt("系统与运维连接", "System & control channel")}
        </h2>
        <dl className="facts">
          {[
            [phrase("系统"), h.os],
            [phrase("架构"), h.arch],
            [phrase("主机组"), h.grp],
            [phrase("版本"), h.version],
            [
              phrase("最近连接"),
              h.seen ? new Date(h.seen * 1000).toLocaleString() : "—",
            ],
          ].map(([k, v]) => (
            <div className="contents" key={k}>
              <dt>{k}</dt>
              <dd>{v || "—"}</dd>
            </div>
          ))}
        </dl>
        <p className="hint">
          {txt(
            "运维心跳与监控上报独立。本机策略和角色须同时允许操作。",
            "Control heartbeats and telemetry are independent. Both role and host policy must permit an action.",
          )}
        </p>
      </section>
    </div>
  );
}
