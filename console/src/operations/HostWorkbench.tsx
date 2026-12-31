import { lazyChunk } from "../ui/ChunkBoundary";
import { useState } from "react";
import { ChevronDown, Rocket } from "lucide-react";
import { phrase, txt } from "../locale";
import { useAccess } from "../shell/Access";
import { useQuery } from "../hooks/useQuery";
import { useDetail } from "../hooks/useDetail";
import type { Form, Run } from "../forms-model";
import { forms } from "../forms-model";
import type { Host as HostData, RecordItem } from "../models";
import type { Snapshot } from "../telemetry";
import { QueryState } from "../ui/QueryState";
import { Button } from "../ui/button";
import { More } from "../ui/More";
import { useConfirmation } from "../ui/confirmation";
import { HostHeader } from "../monitor/detail/HostHeader";
import { Context } from "./Context";
import { useManagement } from "./useManagement";
import "./workbench.css";

const Operations = lazyChunk(
  "host",
  () => import("../host"),
  (m) => m.Host,
);
const Monitor = lazyChunk(
  "monitor",
  () => import("../monitor"),
  (m) => m.Monitor,
);
const History = lazyChunk(
  "History",
  () => import("../monitor/detail/History"),
  (m) => m.default,
  (p) => p.close(),
);
function switchUrl(page: string, id: string, tab = "") {
  const url = new URL(location.href);
  url.pathname = "/" + page + "/" + encodeURIComponent(id);
  if (tab) url.searchParams.set("tab", tab);
  else url.searchParams.delete("tab");
  return url.pathname + url.search + url.hash;
}
function Switch({
  id,
  page,
  others,
  tab,
}: {
  id: string;
  page: string;
  others?: string[];
  tab: string;
}) {
  const [open, toggle] = useState(false),
    [query, find] = useState("");
  const directory = useQuery<{ id: string }[]>(
    open && page === "hosts" ? "/hosts" : undefined,
  );
  const options = others ?? directory.data?.map((h) => h.id) ?? [];
  return (
    <details
      className="quick-switch"
      onToggle={(e) => toggle(e.currentTarget.open)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.currentTarget.open = false;
          e.currentTarget.querySelector("summary")?.focus();
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget))
          e.currentTarget.open = false;
      }}
    >
      <summary className="chip-toggle" title={id}>
        <h1 className="page-title">{id}</h1>
        <ChevronDown size={16} />
      </summary>
      <div className="host-switch">
        <input
          type="search"
          aria-label={phrase("搜索主机")}
          value={query}
          onChange={(e) => find(e.target.value)}
          placeholder={phrase("搜索主机")}
        />
        <QueryState state={directory} />
        {[id, ...options.filter((k) => k !== id).slice(0, 7)]
          .filter((k) => k.toLowerCase().includes(query.toLowerCase()))
          .map((n) => (
            <a
              key={n}
              aria-current={id === n ? "page" : undefined}
              href={switchUrl(page, n, tab)}
            >
              {n}
            </a>
          ))}
        <a href={"/" + page}>{txt("查看全部", "View all")}</a>
      </div>
    </details>
  );
}
type Props = {
  page: string;
  detail: string;
  current: RecordItem;
  edit: (f: Form) => void;
  run: Run;
  change: (url: string) => void;
};
export default function HostWorkbench({
  page,
  detail: id,
  current,
  edit,
  run,
  change,
}: Props) {
  const { can, canOpen, me } = useAccess();
  const { ask, dialog } = useConfirmation();
  const details = useDetail(id, current, can, me!.name);
  const [history, inspect] = useState(false);
  const ops = page === "hosts";
  const h = current as unknown as HostData;
  const host = current as Snapshot;
  const manage = useManagement(id, ops ? h : undefined, ask, run, edit);
  const monitor =
    canOpen("monitor") &&
    (!ops ||
      (!h.revoked &&
        h.caps.includes("monitor") &&
        h.policy.includes("monitor")));
  const tabs = [
    { id: "monitor", name: txt("实时监控", "Monitoring"), allowed: monitor },
    {
      id: "hosts",
      name: txt("主机运维", "Host operations"),
      allowed: canOpen("hosts"),
    },
    {
      id: "alerts",
      name: txt("告警与规则", "Alerts & rules"),
      allowed: monitor,
    },
    {
      id: "billing",
      name: txt("流量与计费", "Traffic & billing"),
      allowed: monitor,
    },
    {
      id: "deployments",
      name: txt("部署记录", "Deployments"),
      allowed: canOpen("releases"),
    },
  ].filter((t) => t.allowed);
  const requested = new URLSearchParams(location.search).get("tab") ?? "";
  const active =
    tabs.some((t) => t.id === requested) &&
    (["deployments"].includes(requested) ||
      (!ops && ["alerts", "billing"].includes(requested)))
      ? requested
      : page;
  const canEdit = monitor && can("rules");
  return (
    <article className="host-workbench">
      {dialog}
      <header className="workbench-head">
        <div className="workbench-identity">
          <Switch
            id={id}
            page={page}
            tab={active === page ? "" : active}
            others={ops ? undefined : host.switches}
          />
          {ops ? (
            <p className="hint">
              {[
                h.grp,
                h.os,
                h.arch,
                h.version,
                h.revoked ? txt("已撤销", "Revoked") : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : (
            <HostHeader host={host} />
          )}
        </div>
        <div className="detail-actions">
          {canEdit && (
            <Button
              variant="outline"
              onClick={() => details.editRules(edit)}
              aria-label={phrase("告警规则")}
            >
              {txt("编辑告警规则", "Edit alert rules")}
            </Button>
          )}
          {canOpen("releases") &&
            can("deploy") &&
            (!ops ||
              (!h.revoked &&
                h.caps.includes("deploy") &&
                h.policy.includes("deploy"))) && (
              <Button onClick={() => edit({ ...forms.releases, host: id })}>
                <Rocket />
                {txt("发起发布", "New release")}
              </Button>
            )}
          {canOpen("hosts") && can("admin") && (
            <More title={id}>
              <Button variant="ghost" onClick={manage.group}>
                {phrase("调整主机组")}
              </Button>
              <Button variant="ghost" onClick={manage.policy}>
                {phrase("调整权限")}
              </Button>
              <Button
                variant="ghost"
                className="danger-outline"
                onClick={manage.revoke}
              >
                {phrase("撤销凭据")}
              </Button>
            </More>
          )}
        </div>
      </header>
      {(details.ruleError || manage.error) && (
        <p role="alert">{details.ruleError || manage.error}</p>
      )}
      <nav
        className="context-tabs"
        aria-label={txt("主机工作台", "Host workspace")}
      >
        {tabs.map((t) => {
          const target =
            t.id === "deployments"
              ? page
              : t.id === "hosts"
                ? "hosts"
                : "monitor";
          const href = switchUrl(target, id, target === t.id ? "" : t.id);
          return (
            <a
              href={href}
              key={t.id}
              aria-current={active === t.id ? "page" : undefined}
              onClick={(e) => {
                if (
                  e.metaKey ||
                  e.ctrlKey ||
                  e.shiftKey ||
                  e.altKey ||
                  e.button !== 0
                )
                  return;
                e.preventDefault();
                if (active !== t.id) change(href);
              }}
            >
              {t.name}
            </a>
          );
        })}
      </nav>
      {active === "monitor" ? (
        <Monitor
          host={host}
          calibrate={canEdit ? () => details.editTraffic(edit) : undefined}
          history={() => inspect(true)}
        />
      ) : active === "hosts" ? (
        <Operations h={h} can={can} run={run} />
      ) : (
        <Context
          tab={active}
          host={host}
          details={details}
          edit={edit}
          run={run}
          canEdit={canEdit}
        />
      )}
      {history && <History host={host} close={() => inspect(false)} />}
    </article>
  );
}
