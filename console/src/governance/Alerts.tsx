import { Check, LoaderCircle } from "lucide-react";
import { ButtonLabel } from "../ui/button";
import { groupName } from "../monitor/fleet/locations";
import { channelName } from "../presentation/alerts";
import { NativeSelect } from "../ui/controls";
import { useState } from "react";
import { phrase, txt } from "../locale";
import { RuleFields } from "../ruleFields";
import { useRules } from "./useRules";
import { type Snapshot, lineName } from "../telemetry";
import { priority } from "../monitor/fleet/metrics";
export function AlertTabs({ rules }: { rules: boolean }) {
  return (
    <nav className="segmented">
      <a
        href="/alerts"
        className={"segmented-btn " + (rules ? "is-active bg-surface" : "")}
      >
        {txt("规则编辑器", "Rule builder")}
      </a>
      <a
        href="/notifications"
        className={"segmented-btn " + (!rules ? "is-active bg-surface" : "")}
      >
        {txt("告警事件流", "Incident feed")}
      </a>
    </nav>
  );
}
function Builder({ host, revision }: { host: Snapshot; revision: number }) {
  const { data, error, busy, saved, save, reload } = useRules(
    host.id,
    revision,
  );
  return (
    <div className="govern-grid">
      <section>
        {error && (
          <div className="system-banner crit" role="alert">
            {error}
            <button className="btn btn-secondary" onClick={reload}>
              {phrase("重试")}
            </button>
          </div>
        )}
        {saved && (
          <div className="system-banner ok" role="status">
            {txt("已保存，等待探针同步。", "Saved. Awaiting agent sync.")}
          </div>
        )}
        {data ? (
          <form
            key={data.revision}
            className="panel rule-builder"
            onSubmit={(e) => {
              e.preventDefault();
              save(new FormData(e.currentTarget));
            }}
          >
            <RuleFields rules={data.rules} />
            <button
              className="btn btn-primary"
              disabled={busy}
              aria-busy={busy}
            >
              {busy ? <LoaderCircle className="btn-progress" /> : <Check />}
              <ButtonLabel
                active={busy}
                idle={phrase("配置监控规则")}
                alternate={phrase("操作中…")}
              />
            </button>
          </form>
        ) : (
          !error && <div className="skeleton h-64" />
        )}
      </section>
      <section className="panel">
        <h2 className="section-title">
          {txt("当前策略与生效范围", "Current policy")}
        </h2>
        <dl className="facts">
          <dt>{phrase("主机")}</dt>
          <dd>{host.id}</dd>
          <dt>{phrase("主机组")}</dt>
          <dd>{groupName(host.grp)}</dd>
          <dt>{txt("线路", "Paths")}</dt>
          <dd>{host.probes?.map((k) => lineName(k)).join(", ") || "—"}</dd>
          <dt>{phrase("修订版")}</dt>
          <dd>{data?.revision ?? "—"}</dd>
          <dt>{phrase("通知渠道")}</dt>
          <dd>
            {(data?.rules.channels as string[] | undefined)
              ?.map(channelName)
              .join(", ") || "—"}
          </dd>
        </dl>
        <p className="hint">
          {txt(
            "仅修改所选主机。线路目标需同时在本地允许列表和探测策略内。",
            "Applies to the selected host. Probe names must be locally approved.",
          )}
        </p>
      </section>
    </div>
  );
}
export function Alerts({
  hosts,
  revision,
}: {
  hosts: Snapshot[];
  revision: number;
}) {
  const [id, pick] = useState("");
  const target =
    hosts.find((h) => h.id === id) ??
    [...hosts]
      .sort((a, b) => priority(b) - priority(a))
      .find((h) => h.online) ??
    hosts[0];
  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">
            {txt("告警规则与通知中心", "Alerts and notifications")}
          </h1>
          <p className="page-head-sub">
            {txt(
              "配置采集间隔、线路目标、通知渠道和资源阈值。",
              "Manage sampling, paths, notifications and resource limits.",
            )}
          </p>
        </div>
        <AlertTabs rules />
      </div>
      {target && (
        <>
          <label className="target-host">
            {txt("应用于", "Apply to")}
            <NativeSelect
              className="select"
              value={target.id}
              aria-label={phrase("主机")}
              onChange={(e) => pick(e.target.value)}
            >
              {hosts.map((h) => (
                <option key={h.id}>{h.id}</option>
              ))}
            </NativeSelect>
          </label>
          <Builder key={target.id} host={target} revision={revision} />
        </>
      )}
    </>
  );
}
