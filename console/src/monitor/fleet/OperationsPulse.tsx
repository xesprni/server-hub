import { useAccess } from "../../shell/Access";
import { txt } from "../../locale";
import { useQuery } from "../../hooks/useQuery";
import type { RecordItem } from "../../models";
import type { Snapshot } from "../../telemetry";

export function OperationsPulse({ hosts }: { hosts: Snapshot[] }) {
  const { canOpen } = useAccess();
  const releases = useQuery<RecordItem[]>(
    canOpen("releases") ? "/releases" : undefined,
  );
  const upgrades = useQuery<RecordItem[]>(
    canOpen("upgrades") ? "/upgrades" : undefined,
  );
  const count = (q: typeof releases, states: string[]) =>
    q.data
      ? q.data.filter((r) => states.includes(String(r.state))).length
      : q.error
        ? "—"
        : "…";
  return (
    <div
      className="pulse"
      title={txt(
        "发布与升级按最近一页统计",
        "Releases and upgrades on the most recent page",
      )}
    >
      {canOpen("releases") && (
        <a href="/releases">
          {txt("近期待审批", "Recent pending")}{" "}
          <strong>{count(releases, ["pending", "exception_pending"])}</strong>
        </a>
      )}
      {canOpen("hosts") && (
        <a href="/hosts">
          {txt("监控主机", "Monitored hosts")} <strong>{hosts.length}</strong>
        </a>
      )}
      {canOpen("upgrades") && (
        <a href="/upgrades">
          {txt("近期升级批次", "Recent upgrades")}{" "}
          <strong>
            {upgrades.data?.length ?? (upgrades.error ? "—" : "…")}
          </strong>
        </a>
      )}
      {canOpen("alerts") && (
        <a href="/alerts">{txt("告警规则", "Alert rules")}</a>
      )}
    </div>
  );
}
