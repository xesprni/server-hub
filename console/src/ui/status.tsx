import { Inbox, Lock, RefreshCw, SearchX, WifiOff } from "lucide-react";
import { txt } from "../locale";
import type { ReactNode } from "react";
export type Tone = "ok" | "crit" | "warn" | "missing" | "offline" | "accent";
export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={"status-pill " + tone}>
      <span className="dot" />
      {children}
    </span>
  );
}
export function StatePanel({
  kind,
  retry,
  code,
}: {
  kind: "empty" | "filtered" | "error" | "revoked";
  retry: () => void;
  code?: number;
}) {
  const [title, desc, action, Icon] = {
    empty: [
      txt("当前账号暂无可见主机", "No visible hosts"),
      txt(
        "尚未分配监控权限，或目标主机尚未接入。请联系管理员核实授权。",
        "Ask an administrator to verify host enrollment and access.",
      ),
      txt("重新检查权限", "Check access"),
      Lock,
    ],
    filtered: [
      txt("没有匹配的主机", "No matching hosts"),
      txt(
        "尝试其他关键词或清除筛选条件。",
        "Try another search or clear the filters.",
      ),
      txt("清除筛选", "Clear filters"),
      SearchX,
    ],
    error: [
      txt("无法读取监控数据", "Unable to load telemetry data"),
      txt(
        "旧读数已清空。请检查网络和权限后重试。",
        "Previous readings were cleared. Check connectivity and permissions, then retry.",
      ),
      txt("重试", "Retry now"),
      WifiOff,
    ],
    revoked: [
      txt("访问权限已失效", "Access ended"),
      txt(
        "旧读数已清空，请重新验证授权。",
        "Readings cleared. Verify your access.",
      ),
      txt("重新验证", "Check access"),
      Lock,
    ],
  }[kind] as [string, string, string, typeof Lock];
  return (
    <section
      role={kind === "error" || kind === "revoked" ? "alert" : "status"}
      className="state-panel"
    >
      <div className={"state-panel-icon " + (kind === "error" ? "crit" : "")}>
        <Icon />
      </div>
      <h3>{title}</h3>
      <p>{desc}</p>
      <button className="btn btn-primary" onClick={retry}>
        <RefreshCw />
        {action}
      </button>
      {kind === "error" && (
        <details className="header-note">
          <summary>{txt("技术详情", "Technical details")}</summary>
          <pre>
            {code
              ? "HTTP " + code
              : txt("监控服务连接未完成", "Telemetry request did not complete")}
          </pre>
        </details>
      )}
    </section>
  );
}

export function EmptyRecords({
  title,
  hint,
}: {
  title: string;
  hint?: string;
}) {
  return (
    <div className="empty-records" role="status">
      <Inbox aria-hidden="true" />
      <strong>{title}</strong>
      {hint && <p>{hint}</p>}
    </div>
  );
}
