import { txt } from "../locale";
import { useQuery } from "../hooks/useQuery";
type Status = {
  inbox: boolean;
  smtp_configured: boolean;
  independent: string[];
};
export function useChannels(host?: string, refreshAt?: number) {
  return useQuery<Status>(
    host ? "/channels?host=" + encodeURIComponent(host) : undefined,
    refreshAt,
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
