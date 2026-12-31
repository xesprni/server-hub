import { useState } from "react";
import { txt, phrase } from "../locale";
import { channels } from "../presentation/alerts";
import { useQuery } from "../hooks/useQuery";
import { QueryState } from "../ui/QueryState";
import type { Snapshot } from "../telemetry";

type Status = {
  inbox: boolean;
  smtp_configured: boolean;
  independent: string[];
};
export function useChannels(host?: string) {
  return useQuery<Status>(
    host ? "/channels?host=" + encodeURIComponent(host) : undefined,
  );
}
export function ChannelState({ id, data }: { id: string; data?: Status }) {
  if (!data) return null;
  const value =
    id === "smtp"
      ? data.smtp_configured
      : id === "inbox"
        ? data.inbox
        : undefined;
  // The Hub names independent providers but never reports their secrets or readiness.
  return (
    <small className={value ? "configured" : "hint"}>
      {value === undefined
        ? data.independent.includes(id)
          ? txt("独立渠道 · 配置状态未知", "Independent · status unavailable")
          : txt("未返回", "Not reported")
        : value
          ? txt("已配置", "Configured")
          : txt("未配置", "Not configured")}
    </small>
  );
}
export default function Channels({ hosts }: { hosts: Snapshot[] }) {
  const [selected, select] = useState("");
  const host = hosts.find((h) => h.id === selected) ?? hosts[0];
  const query = useChannels(host?.id);
  return (
    <>
      {host ? (
        <label>
          {txt("授权主机", "Authorized host")}
          <select value={host.id} onChange={(e) => select(e.target.value)}>
            {hosts.map((h) => (
              <option key={h.id}>{h.id}</option>
            ))}
          </select>
        </label>
      ) : (
        <p>
          {txt(
            "没有获授权的监控主机，无法查询渠道。",
            "Channel status requires an authorized monitored host.",
          )}
        </p>
      )}
      <p className="record-note">
        {txt(
          "只读配置状态。独立渠道由监控端管理，实际投递结果请查看事件流。",
          "Read-only configuration. Independent channels are managed by the monitor. Check incident history for delivery results.",
        )}
      </p>
      <QueryState state={query} />
      {query.data && (
        <div className="channels">
          {Object.entries(channels).map(([id, label]) => (
            <div key={id}>
              <strong>{id === "smtp" ? "SMTP" : label}</strong>
              <ChannelState id={id} data={query.data} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}
