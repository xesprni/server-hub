import { Switch, GroupSummary, Workbench } from "./groups/Workbench";
import { templates, nameOf } from "./groups/schema";
import { Status } from "./Status";
import { PolicyView } from "./Policy";
import { usePlanLocation } from "./useHistoryNavigation";
import { useState, useEffect } from "react";
import { Eye, FileText } from "lucide-react";
import { txt as t } from "../locale";
import { Button } from "../ui/button";
import { Badge, Panel, Review } from "./Common";
import { Original } from "./Catalog";
import { Results, usePreview } from "./Preview";
import {
  clientName,
  labels,
  planPolicies,
  defaultTarget,
  type Plan,
  type Store,
  type Source,
} from "./model";

export function ReadPlan({ plan, store }: { plan: Plan; store: Store }) {
  const [q, filter] = useState(""),
    [file, inspect] = useState<{ s: Source; path: string }>();
  const spec = plan.spec;
  const vector = JSON.stringify(
    store.sources.items.map((x) => [x.id, x.version, x.revision]),
  );
  const state = usePreview(plan, vector + store.epoch, q, true);
  const { show, view, focus, pick, entry } = usePlanLocation(
    plan,
    plan,
    false,
    store.plans[0]?.id || 0,
  );
  const [diagnostic, diagnose] = useState(false);
  useEffect(() => {
    diagnose(false);
    inspect(undefined);
  }, [entry]);
  return (
    <>
      <div className="rt-card rt-pad rt-bar">
        <b>{plan.name}</b>
        {!spec.moduleExceptions && (
          <Switch
            groups={spec.proxyGroups?.length ?? templates(spec).length}
            show={show}
            view={view}
          />
        )}
      </div>
      {show && (
        <Workbench
          store={store}
          plan={plan}
          preview={state.preview}
          failure={state.failure}
          focus={focus}
          pick={pick}
          rules={() => view(false)}
          diagnose={() => {
            state.recheck();
            diagnose(true);
          }}
        />
      )}
      {diagnostic && (
        <Panel
          close={() => diagnose(false)}
          title={t("整案诊断", "Plan diagnostics")}
        >
          {state.preview ? (
            <Review
              value={state.preview}
              jump={(id) => {
                diagnose(false);
                pick(id);
              }}
            />
          ) : (
            <small>{state.failure || t("校验中", "Checking")}</small>
          )}
        </Panel>
      )}
      <div className="rt-stack" style={show ? { display: "none" } : undefined}>
        <div className="rt-card">
          <div className="rt-bar rt-tools">
            <strong>
              {plan.name} · {clientName(spec.client)}
            </strong>
            <Button variant="outline" onClick={state.inspect}>
              <Eye />
              {t("校验与预览", "Validate & preview")}
            </Button>
          </div>
          <div className="rt-pad rt-stack">
            <div className="rt-formline">
              <label>
                {t("方案名称", "Plan name")}
                <input disabled value={plan.name} />
              </label>
              <label>
                {t("业务组", "Group")}
                <input disabled value={plan.group} />
              </label>
              <label>
                {t("客户端", "Client")}
                <input disabled value={clientName(spec.client)} />
              </label>
              <label className="rt-check">
                <input type="checkbox" disabled checked={plan.enabled} />
                {t("启用", "Enabled")}
              </label>
            </div>
            <Status
              health={
                state.waiting
                  ? undefined
                  : (state.preview?.health ??
                    (spec.proxyGroups ? undefined : plan.health))
              }
            />
            <div className="rt-actions">
              <Badge>
                {spec.mode === "hybrid"
                  ? t("混合模式", "Hybrid")
                  : spec.mode === "manual"
                    ? t("手动", "Manual")
                    : t("故障转移", "Failover")}
              </Badge>
              <span>
                {t("本地自定义", "Local overrides")} · {spec.rules.length}
              </span>
              <span>
                {t("方案增补", "Plan additions")} ·{" "}
                {spec.additions.length +
                  (spec.definitions?.filter((x) => x.enabled).length ?? 0)}
              </span>
              <span>
                {t("遥测例外", "Telemetry exceptions")} ·{" "}
                {spec.telemetry || spec.distribution
                  ? t("已启用", "Enabled")
                  : t("未启用", "Off")}
              </span>
            </div>
            <PolicyView spec={spec} />
            <b>
              {spec.policy
                ? t("绑定来源", "Bound sources")
                : t("已选规则源与优先级", "Selected sources in priority order")}
            </b>
            {spec.sources.map(({ id, items }, i) => {
              const s = store.sources.items.find((x) => x.id === id);
              return (
                <div key={id} className="rt-bar rt-ranked">
                  <div className="rt-actions">
                    <b>
                      #{i + 1} {s?.name}
                    </b>
                    <Badge tone={s?.enabled ? "good" : "warn"}>
                      {s?.enabled
                        ? "@" + s.summary.commit.slice(0, 8)
                        : t("不可用", "Unavailable")}
                    </Badge>
                    <small>
                      {items.length} {t("个集合", "sets")}
                    </small>
                  </div>
                  <a href={"/routing?tab=history&source=" + id}>
                    {t("版本", "History")}
                  </a>
                </div>
              );
            })}
          </div>
        </div>
        <Results state={state} spec={spec} />
        <div className="rt-columns">
          <div className="rt-card rt-pad rt-stack">
            <h2>
              {spec.policy
                ? t("来源与规则", "Source inventory")
                : t("按序匹配规则", "Ordered rules")}
            </h2>
            <input
              type="search"
              aria-label={t("检索已选规则", "Find selected rules")}
              value={q}
              onChange={(e) => filter(e.target.value)}
              placeholder={t("按路径或域名筛选", "Filter paths or domains")}
            />
            {[...spec.rules, ...spec.additions]
              .filter((r) => r.value.toLowerCase().includes(q.toLowerCase()))
              .map((r) => (
                <div className="rt-bar" key={r.id}>
                  <code>
                    {r.type} · {r.value}
                  </code>
                  <b>{nameOf(spec, r.target)}</b>
                </div>
              ))}
            {spec.definitions
              ?.filter(
                (r) =>
                  r.enabled && r.code.toLowerCase().includes(q.toLowerCase()),
              )
              .map((r) => (
                <div className="rt-bar" key={r.code}>
                  <span>{r.code}</span>
                  <b>{nameOf(spec, r.target)}</b>
                </div>
              ))}
            {spec.sources.map((sel) => {
              const s = store.sources.items.find((x) => x.id === sel.id);
              return (
                s && (
                  <div className="rt-stack-sm" key={s.id}>
                    <b>{s.name}</b>
                    {sel.items
                      .filter((i) =>
                        i.path.toLowerCase().includes(q.toLowerCase()),
                      )
                      .map((item) => (
                        <div className="rt-bar rt-ranked" key={item.path}>
                          <code>
                            {spec.distribution?.dns.includes(item.path)
                              ? t("DNS 转换 · ", "DNS view · ")
                              : ""}
                            {item.path}
                          </code>
                          <div className="rt-actions">
                            <span>
                              {item.enabled
                                ? nameOf(spec, item.target)
                                : t("已停用", "Disabled")}
                            </span>
                            <Button
                              variant="outline"
                              onClick={() =>
                                inspect({
                                  s,
                                  path: spec.distribution?.dns.includes(
                                    item.path,
                                  )
                                    ? item.path.slice(4)
                                    : item.path,
                                })
                              }
                            >
                              <FileText />
                              {t("原文", "Inspect")}
                            </Button>
                          </div>
                        </div>
                      ))}
                  </div>
                )
              );
            })}
            <div className="rt-bar">
              <Badge>{t("最终兜底", "Final route")}</Badge>
              <b>{nameOf(spec, spec.terminal)}</b>
            </div>
          </div>
          <div className="rt-card rt-pad">
            {spec.moduleExceptions ? (
              <>
                <h2>{t("广告模块精确例外", "Ad module exceptions")}</h2>
                {spec.moduleExceptions.map((x, i) => (
                  <p key={i}>
                    <code>{x}</code>
                  </p>
                ))}
              </>
            ) : (
              <>
                <h2>{t("策略组与默认出口", "Policy destinations")}</h2>
                <GroupSummary spec={spec} pick={pick} />
                {!spec.proxyGroups &&
                  planPolicies(spec).map((k) => (
                    <div className="rt-matrix" key={k}>
                      <b>{labels[k] ?? k}</b>
                      {labels[spec.targets[k] || defaultTarget(k, spec)] ??
                        defaultTarget(k, spec)}
                    </div>
                  ))}
              </>
            )}
          </div>
        </div>
      </div>
      {file && (
        <Original
          s={file.s}
          file={{ name: file.path, path: file.path }}
          close={() => inspect(undefined)}
        />
      )}
    </>
  );
}
