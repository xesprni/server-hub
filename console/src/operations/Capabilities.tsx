import { groupName } from "../monitor/fleet/locations";
import { permissionName, systemName } from "../presentation/operations";
import { localTime } from "../presentation/terms";
import { txt, phrase } from "../locale";
import type { Host } from "../models";
import { useAccess } from "../shell/Access";
import { Pill } from "../ui/status";
export function Capabilities({ h }: { h: Host }) {
  const caps = h.caps;
  const { can } = useAccess();
  const enabled = h.policy.filter(
    (k) => caps.includes(k) && can(k) && !h.revoked,
  );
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
                <span
                  className="meta-chip"
                  key={k}
                  title={
                    enabled.includes(k)
                      ? undefined
                      : txt(
                          "已锁定，请核对角色、策略与主机授权",
                          "Locked. Check role, policy and host authorization.",
                        )
                  }
                >
                  {permissionName(k)}
                </span>
              ))
            : phrase("尚未注册")}
        </div>
        <div className="cap-row">
          <h3>{txt("当前可用", "Available now")}</h3>
          {enabled.length
            ? enabled.map((k) => (
                <Pill key={k} tone="ok">
                  {permissionName(k)}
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
            [phrase("系统"), systemName(h.os ?? "—")],
            [phrase("架构"), h.arch],
            [phrase("主机组"), groupName(h.grp)],
            [phrase("版本"), h.version],
            [phrase("最近连接"), localTime(h.seen)],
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
