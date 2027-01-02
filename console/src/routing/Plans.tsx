import { newKey } from "./model";
import {
  Workbench as GroupWorkbench,
  Switch,
  GroupSummary,
} from "./groups/Workbench";
import {
  targets,
  nameOf,
  templates,
  initialTarget,
  chooseTarget,
} from "./groups/schema";
import { usePlanLocation, useHistoryNavigation } from "./useHistoryNavigation";
import { useState, useEffect, useRef } from "react";
import {
  Eye,
  Link2,
  Plus,
  Save,
  SlidersHorizontal,
  Trash2,
  Layers3,
} from "lucide-react";
import { txt as t } from "../locale";
import { Button } from "../ui/button";
import { directImpact } from "./studio/impact/references";
import { useConfirmation } from "../ui/confirmation";
import { Badge, Order, Panel, shift, useWork, Review } from "./Common";
import { ReadPlan } from "./ReadPlan";
import { usePreview, Results } from "./Preview";
import { Status } from "./Status";
import { Import } from "./Import";
import { PolicyView } from "./Policy";
import {
  boundExtras,
  appendSet,
  ingredients,
  canPick,
  canSwitch,
  terminalRoute,
  replaceSet,
  Exceptions,
} from "./Distribution";
import { Bindings } from "./Bindings";
import { Projects } from "./Projects";
import { Catalog } from "./Catalog";
import { routing } from "./transport";
import {
  clientName,
  defaultTarget,
  exits,
  type Health,
  labels,
  planPolicies,
  type Plan,
  type Spec,
  type Custom,
  type Store,
  type Source,
} from "./model";
const modes: Record<string, string> = {
  hybrid: t("混合", "Hybrid"),
  manual: t("手动", "Manual"),
  fallback: t("故障转移", "Failover"),
};
function blank(group: string): Plan {
  return {
    id: 0,
    name: "",
    group,
    enabled: true,
    revision: 0,
    conflicts: [],
    spec: {
      client: "mihomo",
      mode: "hybrid",
      adBlock: false,
      sniff: true,
      rejectQuic: false,
      rules: [],
      additions: [],
      sources: [],
      targets: {},
      terminal: "Final",
      decisions: {},
      resolutions: "",
      conversions: {},
    },
  };
}
function Target({
  spec,
  value,
  change,
  advertising = false,
}: {
  spec: Spec;
  value: string;
  change: (v: string) => void;
  advertising?: boolean;
}) {
  return (
    <select
      aria-label={t("目标策略", "Policy")}
      value={value}
      onChange={(e) => change(e.target.value)}
    >
      {!value && (
        <option value="" disabled>
          {chooseTarget()}
        </option>
      )}
      {[
        ...new Set([
          ...targets(spec),
          ...(value ? [value] : []),
          ...(advertising ? ["Advertising"] : []),
        ]),
      ].map((k) => (
        <option key={k} value={k}>
          {nameOf(spec, k)}
        </option>
      ))}
    </select>
  );
}
function CustomEditor({
  spec,
  items,
  update,
}: {
  spec: Spec;
  items: Custom[];
  update: (r: Custom[]) => void;
}) {
  const edit = (i: number, fields: Partial<Custom>) =>
    update(items.map((r, j) => (i === j ? { ...r, ...fields } : r)));
  return (
    <div className="rt-stack-sm">
      {items.map((r, i) => (
        <div className="rt-rule" key={r.id}>
          <Order
            index={i}
            count={items.length}
            move={(d) => update(shift(items, i, d))}
          />
          <select
            aria-label={t("匹配方式", "Match type")}
            value={r.type}
            onChange={(e) => edit(i, { type: e.target.value })}
          >
            {[
              "DOMAIN",
              "DOMAIN-SUFFIX",
              "DOMAIN-KEYWORD",
              "IP-CIDR",
              "IP-CIDR6",
              "IP-ASN",
            ].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <input
            aria-label={t("匹配内容", "Match value")}
            placeholder="example.org"
            value={r.value}
            onChange={(e) => edit(i, { value: e.target.value })}
          />
          <Target
            spec={spec}
            value={r.target}
            change={(target) => edit(i, { target })}
          />
          <input
            aria-label={t("启用规则", "Enable rule")}
            type="checkbox"
            checked={r.enabled}
            onChange={(e) => edit(i, { enabled: e.target.checked })}
          />
          <button
            aria-label={t("移除规则", "Remove rule")}
            onClick={() => update(items.filter((x) => x !== r))}
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <Button
        variant="outline"
        onClick={() =>
          update([
            ...items,
            {
              id: newKey(),
              target: initialTarget(spec),
              value: "",
              type: "DOMAIN-SUFFIX",
              enabled: true,
            },
          ])
        }
      >
        <Plus />
        {t("添加规则", "Add rule")}
      </Button>
    </div>
  );
}
function Workbench({
  store,
  initial,
  report,
  gate,
  issue,
  select,
}: {
  store: Store;
  initial: Plan;
  gate: (id: number) => void;
  report: (s: { id: number; revision: number; health?: Health }) => void;
  issue: (p: number) => void;
  select: (id: number) => void;
}) {
  const [plan, edit] = useState(initial),
    [picking, pick] = useState<Source>(),
    [replacing, replace] = useState(""),
    [combining, combine] = useState(false),
    [pickerError, warnPicker] = useState(""),
    [q, search] = useState(""),
    [status, message] = useState("");
  const spec = plan.spec.distribution
      ? {
          ...plan.spec,
          distribution: {
            ...plan.spec.distribution,
            extra: boundExtras(plan.spec, store.sources.items),
          },
        }
      : plan.spec,
    write = store.sources.write,
    mi = spec.client === "mihomo";
  const { busy, notice, run } = useWork();
  const { ask, dialog } = useConfirmation();
  const vector = store.sources.items
    .map((s) => [s.id, s.revision, s.version, s.enabled].join(":"))
    .join("|");
  const [diagnostic, diagnose] = useState(false),
    [conflict, stale] = useState(false);
  const session = useRef(true);
  const browser = useHistoryNavigation();
  useEffect(
    () => () => {
      session.current = false;
    },
    [],
  );
  const result = usePreview(
    plan,
    vector + store.epoch + store.sources.merged,
    q,
  );
  const dirty =
    plan.name !== initial.name ||
    plan.enabled !== initial.enabled ||
    plan.group !== initial.group ||
    JSON.stringify(plan.spec) !== JSON.stringify(initial.spec);
  const {
    show,
    view,
    focus,
    pick: pickGroup,
    entry,
  } = usePlanLocation(plan, initial, dirty, store.plans[0]?.id);
  const jump = pickGroup;
  useEffect(() => {
    diagnose(false);
    pick(undefined);
  }, [entry]);
  const outdated =
    conflict || (initial.id === plan.id && initial.revision > plan.revision);
  const health =
    outdated || result.waiting
      ? undefined
      : (result.preview?.health ??
        (!dirty &&
        !result.active &&
        (!spec.proxyGroups || initial.health?.selectSubscription)
          ? initial.health
          : undefined));
  useEffect(
    () => report({ id: plan.id, revision: plan.revision, health }),
    [plan.id, plan.revision, health, report],
  );
  const issueOk =
    !!plan.id &&
    plan.enabled &&
    !dirty &&
    !health?.templateOnly &&
    !health?.pendingSources?.length &&
    !health?.restrictedInputs?.length &&
    !outdated &&
    !!health &&
    health.state !== "blocked" &&
    !initial.conflicts?.length;
  useEffect(() => {
    gate(issueOk ? plan.id : 0);
    return () => gate(0);
  }, [issueOk, plan.id, gate]);
  const { preview, inspect } = result;
  const change = (v: Partial<Plan>) => {
    const next = { ...plan, ...v };
    if (next.name !== plan.name || next.enabled !== plan.enabled)
      next.spec = { ...next.spec, accepted: "" };
    edit(next);
    message("");
  };
  const modify = (v: Partial<Spec>) =>
    change({ spec: { ...spec, accepted: "", ...v } });
  const available = store.sources.items.filter(
    (s) => s.enabled && (s.group === "*" || s.group === plan.group),
  );
  const pending = available.filter((s) =>
    health?.pendingSources?.includes(s.id),
  );
  const sync = pending.length > 0 && (
    <div className="rt-bar rt-pad rt-alert">
      <span>
        {t("首次下发前需同步", "Sync before first delivery")} ·{" "}
        {pending.map((s) => s.name).join(" / ")}
        {pending.some((s) => s.summary.access === "mixed") && (
          <small>
            {t(
              " · 混合目录仅同步逐文件授权的路径。",
              " · Mixed directories sync only individually approved paths.",
            )}
          </small>
        )}
      </span>
      {pending.some((s) => s.canEdit && s.canSync !== false) && (
        <Button
          disabled={busy || pending.some((s) => s.state === "syncing")}
          onClick={() =>
            run(async () => {
              try {
                for (const s of pending)
                  if (s.canEdit && s.canSync !== false)
                    await routing.sync(s.id);
              } finally {
                store.reload();
              }
            })
          }
        >
          {t("同步所需来源", "Sync required sources")}
        </Button>
      )}
    </div>
  );
  const update = (i: number, items: Spec["sources"][0]["items"]) =>
    modify({
      sources: spec.sources.map((s, j) => (i === j ? { ...s, items } : s)),
      resolutions: "",
    });
  const save = () =>
    run(async () => {
      if (!(preview?.valid || preview?.canSave) || outdated) return;
      const confirmDirect = !!plan.id && directImpact(initial.spec, plan.spec);
      if (
        confirmDirect &&
        !(await ask(
          t(
            "停用或移除策略组可能让规则、最终出口或父组改走直连（DIRECT），流量将不再经过代理。确认保存并生效？",
            "Disabling or removing this group may route rules, the final exit or a parent through DIRECT. Confirm direct traffic and save?",
          ),
        ))
      )
        return;
      let updated;
      try {
        updated = await routing.save(
          plan,
          preview.versions,
          preview.groupProof,
          confirmDirect,
        );
      } catch (err) {
        if ((err as { status?: number }).status === 409) stale(true);
        throw err;
      }
      if (!session.current) return;
      edit({ ...updated, conflicts: [] });
      message(t("方案已保存", "Plan saved"));
      store.reload();
      if (show && updated.spec.proxyGroups) {
        const pg =
          updated.spec.proxyGroups.find((g) => g.id === focus) ??
          updated.spec.proxyGroups[0];
        browser.navigate(
          {
            tab: "plans",
            plan: String(updated.id),
            view: "groups",
            pg: pg?.id || "",
          },
          true,
        );
      } else if (!plan.id) select(updated.id);
    });
  const controls = (
    <div className="rt-bar rt-tools">
      <div className="rt-actions">
        <b>{plan.name || t("新建方案", "New plan")}</b>
        <Badge>{clientName(spec.client)}</Badge>
        <small>
          {t("修订", "Revision")} {plan.revision}
        </small>
      </div>
      <div className="rt-actions">
        <Button
          variant="outline"
          disabled={
            busy ||
            !plan.group.trim() ||
            !plan.name.trim() ||
            !spec.sources.length
          }
          onClick={inspect}
        >
          <Eye />
          {t("校验与预览", "Validate & preview")}
        </Button>
        {write && (
          <Button
            variant="outline"
            disabled={busy || !(preview?.valid || preview?.canSave) || outdated}
            onClick={save}
          >
            <Save />
            {t("保存方案", "Save plan")}
          </Button>
        )}
        {write && !!plan.id && plan.enabled && !!initial.conflicts?.length && (
          <Button
            variant="outline"
            disabled={busy || dirty || outdated}
            onClick={() =>
              run(async () => {
                if (
                  !(await ask(
                    t(
                      "仅停用此方案并暂停关联下发？",
                      "Disable this plan and suspend its downloads?",
                    ),
                  ))
                )
                  return;
                const saved = await routing.deactivatePlan(plan);
                if (!session.current) return;
                edit({ ...plan, ...saved });
                store.reload();
                message(t("方案已停用", "Plan disabled"));
              })
            }
          >
            {t("仅停用方案", "Disable plan only")}
          </Button>
        )}
        {write && !!plan.id && (
          <Button disabled={!issueOk} onClick={() => issue(plan.id)}>
            <Link2 />
            {t("从此方案下发", "Create link")}
          </Button>
        )}
        {write && !!plan.id && (
          <Button
            variant="ghost"
            disabled={
              busy ||
              dirty ||
              outdated ||
              store.links.some((l) => l.plan === plan.id)
            }
            onClick={() =>
              run(async () => {
                if (
                  !(await ask(
                    t(
                      "确认删除未关联链接的方案 ",
                      "Delete this unlinked plan? ",
                    ) + plan.name,
                  ))
                )
                  return;
                await routing.deletePlan(plan);
                browser.navigate(
                  { tab: "plans", plan: "", pg: "", view: "" },
                  true,
                );
                store.reload();
              })
            }
          >
            <Trash2 />
            {t("删除方案", "Delete plan")}
          </Button>
        )}
      </div>
    </div>
  );
  const fields = (
    <div className="rt-formline">
      <label>
        {t("方案名称", "Plan name")}
        <input
          value={plan.name}
          onChange={(e) => change({ name: e.target.value })}
        />
      </label>
      <label>
        {t("业务组", "Group")}
        <input
          disabled={!!plan.id || !!spec.policy}
          list="rt-groups"
          required
          aria-invalid={!plan.group.trim()}
          value={plan.group}
          onChange={(e) =>
            change({
              group: e.target.value,
              spec: { ...spec, sources: [] },
            })
          }
        />
        {!plan.group.trim() && (
          <small role="alert">
            {t("请先指定业务组", "Choose a group before previewing")}
          </small>
        )}
      </label>
      <label>
        {t("客户端", "Client")}
        <select
          disabled={!!plan.id || !!spec.policy}
          value={spec.client}
          onChange={(e) =>
            modify({
              client: e.target.value as Spec["client"],
              adBlock: false,
            })
          }
        >
          <option value="mihomo">Mihomo / Clash Meta</option>
          <option value="shadowrocket">Shadowrocket</option>
        </select>
      </label>
      <label className="rt-check">
        <input
          type="checkbox"
          checked={plan.enabled}
          onChange={(e) => change({ enabled: e.target.checked })}
        />
        {t("启用", "Enabled")}
      </label>
    </div>
  );
  if (spec.moduleExceptions) {
    return (
      <>
        {dialog}
        {initial.conflicts?.length > 0 && (
          <div className="rt-bar rt-alert">
            <b>
              {t(
                "依赖的来源不可用，发布与签发已暂停。",
                "A required source is unavailable. Publishing and issuance are blocked.",
              )}
            </b>
            <a href="/routing/sources">{t("检查来源", "Check sources")} →</a>
          </div>
        )}
        <div className="rt-card">
          {controls}
          <Status health={health} /> {sync}
          <fieldset className="rt-pad rt-stack" disabled={!write || busy}>
            {fields}{" "}
            <label>
              {t(
                "广告模块的精确例外，每行一个域名",
                "Exact exceptions for the ad module, one domain per line",
              )}
              <Exceptions
                values={spec.moduleExceptions}
                update={(moduleExceptions) => modify({ moduleExceptions })}
              />
            </label>
          </fieldset>
        </div>
        {notice}
        {status && <Badge tone="good">{status}</Badge>}
        {!outdated && <Results state={result} spec={spec} modify={modify} />}
        {dirty && (
          <small role="status">{t("有未保存更改", "Unsaved changes")}</small>
        )}
      </>
    );
  }
  return (
    <>
      <div className="rt-card rt-pad rt-stack-sm">
        <div className="rt-bar">
          <b>{plan.name || t("新建方案", "New plan")}</b>
          <Switch
            groups={spec.proxyGroups?.length ?? templates(spec).length}
            show={show}
            view={view}
          />
        </div>
        <Status health={health} />
        {sync}
        {write && (
          <Bindings
            spec={spec}
            health={health}
            available={available}
            modify={modify}
            pick={(alias, source, append = false) => {
              combine(append);
              replace(alias);
              pick(source);
            }}
          />
        )}
      </div>
      {dirty && (
        <div className="rt-dirty" role="status">
          {t(
            "有未保存更改 · 仅留在本页",
            "Unsaved changes · kept on this page only",
          )}
        </div>
      )}
      {outdated && (
        <div role="alert" className="pg-stale rt-bar">
          {t("并发修订冲突 · 需刷新", "Concurrent revision · refresh required")}
          <Button variant="outline" onClick={browser.reload}>
            {t("刷新至最新修订", "Reload latest revision")}
          </Button>
        </div>
      )}
      {show && (
        <>
          <GroupWorkbench
            store={store}
            plan={plan}
            preview={outdated ? undefined : preview}
            modify={modify}
            onSave={save}
            onIssue={issueOk ? () => issue(plan.id) : undefined}
            focus={focus}
            pick={pickGroup}
            rules={() => view(false)}
            diagnose={() => {
              result.recheck();
              diagnose(true);
            }}
            busy={busy}
            failure={result.failure}
            stale={outdated}
          />
          {notice}
          {status && <Badge>{status}</Badge>}
        </>
      )}
      {diagnostic && (
        <Panel
          close={() => diagnose(false)}
          title={t("整案诊断", "Plan diagnostics")}
        >
          {outdated ? (
            <p className="pg-stale">
              {t("请刷新并重验", "Refresh and validate again")}
            </p>
          ) : preview ? (
            <>
              <Review
                value={preview}
                jump={(id) => {
                  diagnose(false);
                  pickGroup(id);
                }}
              />
              {!preview.valid &&
                !!(
                  preview.unresolved ||
                  preview.unsupported ||
                  preview.reviewProof ||
                  !preview.health?.groupErrors
                ) && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      diagnose(false);
                      view(false);
                    }}
                  >
                    {t("返回规则处理", "Review rules")}
                  </Button>
                )}
            </>
          ) : (
            <small>{result.failure || t("校验中", "Checking")}</small>
          )}
        </Panel>
      )}
      <div className="rt-stack" style={show ? { display: "none" } : undefined}>
        {dialog}
        {initial.conflicts?.length > 0 && (
          <div className="rt-bar rt-alert">
            <b>
              {t(
                "依赖的来源不可用，发布与签发已暂停。",
                "A required source is unavailable. Publishing and issuance are blocked.",
              )}
            </b>
            <a href="/routing/sources">{t("检查来源", "Check sources")} →</a>
          </div>
        )}
        <div className="rt-card">
          {controls}{" "}
          <fieldset className="rt-pad rt-stack" disabled={!write || busy}>
            <div className="rt-summary rt-flow">
              {[
                [
                  t("本地覆盖", "Local overrides"),
                  t("优先匹配自定义条件", "Match custom conditions first"),
                ],
                [
                  t("方案增补", "Plan additions"),
                  t("独立维护项目补充规则", "Keep project additions separate"),
                ],
                [
                  spec.policy
                    ? t("跨源匹配", "Cross-source order")
                    : t("有序规则源", "Ordered sources"),
                  t("保留来源内部的原始顺序", "Preserve each source’s order"),
                ],
                [t("最终兜底", "Final route"), nameOf(spec, spec.terminal)],
              ].map(([title, hint], i) => (
                <div className="rt-box" key={title}>
                  <b>
                    {i + 1} · {title}
                  </b>
                  <small>{hint}</small>
                </div>
              ))}
            </div>
            {dirty && (
              <small>
                {t(
                  "本页修改未保存。校验通过后方可保存。",
                  "Unsaved edits. Validate before saving.",
                )}
              </small>
            )}
            {spec.distribution ? (
              <PolicyView spec={spec} modify={modify} />
            ) : spec.policy && spec.profile ? (
              <>
                <PolicyView spec={spec} modify={modify} />
                <Import
                  group={plan.group}
                  spec={spec}
                  modify={modify}
                  available={available}
                />
              </>
            ) : !!spec.profile ||
              (!plan.id && !spec.sources.length && !spec.definitions?.length) ||
              (!spec.profile &&
                (spec.telemetry ||
                  spec.variants ||
                  spec.template ||
                  spec.policy)) ? (
              <Import
                group={plan.group}
                spec={spec}
                modify={modify}
                available={available}
              />
            ) : null}
            <div className="rt-stack-sm">
              <b>
                {spec.policy
                  ? t("绑定来源", "Bound sources")
                  : t(
                      "已选规则源与优先级",
                      "Selected sources in priority order",
                    )}
              </b>
              {spec.sources.map(({ id, items }, i) => {
                const s = store.sources.items.find((x) => x.id === id);
                return (
                  <div className="rt-bar rt-ranked" key={id}>
                    <div className="rt-actions">
                      {!spec.policy && (
                        <Order
                          index={i}
                          count={spec.sources.length}
                          move={(d) =>
                            modify({
                              sources: shift(spec.sources, i, d),
                              resolutions: "",
                            })
                          }
                        />
                      )}
                      <strong>
                        {i + 1}. {s?.name || t("不可用", "Unavailable")}
                      </strong>
                      <Badge tone={s?.enabled && !s.error ? "" : "warn"}>
                        {s?.enabled
                          ? "@" + s.summary.commit.slice(0, 8)
                          : t("已停用", "Disabled")}
                      </Badge>
                      {s?.error && (
                        <Badge tone="warn">
                          {t("保留旧版", "Previous snapshot")}
                        </Badge>
                      )}
                      <small>
                        {items.length} {t("个集合", "sets")}
                      </small>
                    </div>
                    <div className="rt-actions">
                      {spec.policy && (
                        <select
                          aria-label={
                            t("切换绑定来源", "Change bound source") +
                            " " +
                            (i + 1)
                          }
                          value={id}
                          onChange={(e) => {
                            const next = Number(e.target.value);
                            if (spec.policy)
                              modify({
                                distribution: spec.distribution
                                  ? {
                                      ...spec.distribution,
                                      combine: Object.fromEntries(
                                        Object.entries(
                                          spec.distribution.combine ?? {},
                                        ).map(([k, items]) => [
                                          k,
                                          items.map((b) =>
                                            b.sourceId === id
                                              ? { ...b, sourceId: next }
                                              : b,
                                          ),
                                        ]),
                                      ),
                                      extra: Object.fromEntries(
                                        Object.entries(
                                          spec.distribution.extra,
                                        ).map(([name, x]) => [
                                          name,
                                          typeof x !== "string" &&
                                          x.sourceId === id
                                            ? { ...x, sourceId: next }
                                            : x,
                                        ]),
                                      ),
                                    }
                                  : undefined,
                                sources: spec.sources.map((source, index) =>
                                  index === i
                                    ? { ...source, id: next }
                                    : source,
                                ),
                                projectSource:
                                  spec.projectSource === id
                                    ? next
                                    : spec.projectSource,
                                resolutions: "",
                                policy: { ...spec.policy, excluded: [] },
                              });
                          }}
                        >
                          {!available.some((x) => x.id === id) && (
                            <option value={id} disabled>
                              {t("不可用", "Unavailable")}
                            </option>
                          )}
                          {available
                            .filter(
                              (x) =>
                                x.version &&
                                (!spec.distribution ||
                                  !!x.origin.compose === !!s?.origin.compose) &&
                                canSwitch(spec, id, x) &&
                                !spec.sources.some(
                                  (bound) =>
                                    bound.id !== id && bound.id === x.id,
                                ) &&
                                x.origin.adapter ===
                                  (spec.distribution
                                    ? s?.origin.adapter
                                    : spec.projectSource === id
                                      ? "v2fly"
                                      : "meta"),
                            )
                            .map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.name} · {x.summary.commit.slice(0, 8)}
                              </option>
                            ))}
                        </select>
                      )}
                      {s && (
                        <a href={"/routing?tab=history&source=" + s.id}>
                          {t("版本", "History")}
                        </a>
                      )}
                      {!spec.policy && (
                        <Button
                          variant="ghost"
                          onClick={() =>
                            modify({
                              sources: spec.sources.filter((x) => x.id !== id),
                              resolutions: "",
                            })
                          }
                        >
                          {t("移出组合", "Remove")}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
              {spec.distribution ? (
                <select
                  value=""
                  aria-label={t("添加规则集合", "Add a rule set")}
                  onChange={(e) =>
                    pick(available.find((s) => s.id === Number(e.target.value)))
                  }
                >
                  <option disabled value="">
                    {t(
                      "从已同步的来源添加集合…",
                      "Add a set from a synced source…",
                    )}
                  </option>
                  {available
                    .filter((s) => canPick(s))
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              ) : spec.policy ? (
                !plan.id && (
                  <Button
                    variant="outline"
                    onClick={() =>
                      modify({
                        ...blank(plan.group).spec,
                        client: spec.client,
                        rules: spec.rules,
                        additions: spec.additions,
                        targets: spec.targets,
                        policy: undefined,
                        projectSource: undefined,
                        template: false,
                        variants: false,
                        telemetry: false,
                        definitions: [],
                        profile: undefined,
                        importReceipt: undefined,
                        terminalCoverage: false,
                      })
                    }
                  >
                    {t("清空组合选择", "Clear template selection")}
                  </Button>
                )
              ) : (
                <select
                  aria-label={t("添加来源", "Add a source")}
                  value=""
                  onChange={(e) =>
                    modify({
                      sources: [
                        ...spec.sources,
                        { id: Number(e.target.value), items: [] },
                      ],
                      resolutions: "",
                    })
                  }
                >
                  <option disabled value="">
                    {t("添加当前业务组的来源…", "Add a source in this group…")}
                  </option>
                  {available
                    .filter(
                      (s) =>
                        canPick(s) && !spec.sources.some((x) => x.id === s.id),
                    )
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              )}
            </div>
            {fields}{" "}
            <div className="rt-three">
              <div className="rt-box">
                <div className="rt-bar">
                  <b>{t("策略模式", "Routing mode")}</b>
                  <Badge>
                    {spec.mode === "hybrid"
                      ? t("混合模板", "Hybrid template")
                      : t("本地派生", "Local variant")}
                  </Badge>
                </div>
                {spec.distribution ? (
                  <p>
                    {t(
                      "出口由策略组的类型和成员顺序决定。",
                      "Group types and member order determine routing.",
                    )}
                  </p>
                ) : (
                  <>
                    <div className="rt-segment">
                      {Object.keys(modes).map((k) => (
                        <button
                          key={k}
                          aria-pressed={spec.mode === k}
                          onClick={() => modify({ mode: k })}
                        >
                          {modes[k]}
                        </button>
                      ))}
                    </div>
                    <small>
                      {t(
                        "混合模式按区域切换，手动与故障转移是本地选项。",
                        "Hybrid uses regional failover. Manual and failover modes are local options.",
                      )}
                    </small>
                  </>
                )}
              </div>
              <div className="rt-box">
                <b>{t("广告策略", "Ad policy")}</b>
                {mi && spec.distribution ? (
                  <p>
                    {t(
                      "在广告策略组中将 PASS 或 REJECT 排到首位，设置默认选择。",
                      "Put PASS or REJECT first in the ad group to set its default.",
                    )}
                  </p>
                ) : mi ? (
                  <>
                    <label className="rt-check">
                      <input
                        type="checkbox"
                        checked={spec.adBlock}
                        onChange={(e) => modify({ adBlock: e.target.checked })}
                      />
                      {spec.adBlock
                        ? t("拒绝广告", "Block ads")
                        : t("继续匹配后续规则", "Continue matching")}
                    </label>
                    <small>
                      {t(
                        "只对目标为广告拦截的规则集生效。",
                        "Applies to rule sets assigned to ad blocking.",
                      )}
                    </small>
                  </>
                ) : (
                  <p>
                    {t(
                      "可单独签发广告拦截模块，客户端自行启停。所有规则需指向拒绝。",
                      "Issue a separate ad module for reject-only plans. Enable it in the client.",
                    )}
                  </p>
                )}
              </div>
              <div className="rt-box">
                <b>{t("客户端选项", "Client settings")}</b>
                {mi && (
                  <label className="rt-check">
                    <input
                      type="checkbox"
                      checked={spec.sniff}
                      onChange={(e) => modify({ sniff: e.target.checked })}
                    />
                    {t("域名嗅探", "Domain sniffing")}
                  </label>
                )}
                {spec.policy ? (
                  <Badge>{t("选择性 QUIC", "Selective QUIC")}</Badge>
                ) : (
                  <label className="rt-check">
                    <input
                      type="checkbox"
                      checked={spec.rejectQuic}
                      onChange={(e) => modify({ rejectQuic: e.target.checked })}
                    />
                    {t("拒绝 UDP 443", "Reject UDP 443")}
                  </label>
                )}
                <small>
                  {t(
                    "使用 IP-ASN 需客户端具备 ASN 数据库。",
                    "IP-ASN requires a client-side ASN database.",
                  )}
                </small>
              </div>
            </div>
          </fieldset>
        </div>
        {notice}
        {status && <Badge tone="good">{status}</Badge>}
        {!outdated && <Results state={result} spec={spec} modify={modify} />}
        <div className="rt-columns">
          <div className="rt-card rt-stack">
            <div className="rt-tools rt-stack-sm">
              <h2>
                {spec.policy
                  ? t("本地规则与项目定义", "Local rules and definitions")
                  : t("按序匹配规则", "Ordered rules")}
              </h2>
              <small>
                {t(
                  spec.policy
                    ? "本地覆盖与增补优先。跨源顺序和 QUIC 引用可在上方的组合中调整。"
                    : "本地自定义优先，其次是方案增补、原始来源和最终兜底。用上下按钮或 Alt + 方向键排序。",
                  spec.policy
                    ? "Local rules and additions come first. Edit provider order and QUIC references above."
                    : "Local rules precede additions, ordered sources and the final route. Reorder with arrows or Alt + ↑/↓.",
                )}
              </small>
              <input
                value={q}
                onChange={(e) => search(e.target.value)}
                placeholder={t(
                  "筛选路径或查询匹配来源",
                  "Filter paths or trace a match",
                )}
              />
            </div>
            <fieldset disabled={!write || busy} className="rt-pad rt-stack">
              {!spec.distribution && (
                <Projects spec={spec} modify={modify} store={store} />
              )}
              <details open={!!spec.rules.length || undefined}>
                <summary>
                  {t("本地自定义", "Local overrides")} · {spec.rules.length}
                </summary>
                <CustomEditor
                  spec={spec}
                  items={spec.rules}
                  update={(rules) => modify({ rules })}
                />
              </details>
              <details>
                <summary>
                  {t("方案自有增补", "Plan additions")} ·{" "}
                  {spec.additions.length}
                </summary>
                <CustomEditor
                  spec={spec}
                  items={spec.additions}
                  update={(additions) => modify({ additions })}
                />
              </details>
              {!!Object.keys(spec.conversions).length && (
                <details>
                  <summary>
                    {t("小火箭转换", "Shadowrocket conversions")}
                  </summary>
                  {Object.entries(spec.conversions).map(([key, v]) => (
                    <div key={key} className="rt-actions">
                      <code>
                        {key} → {v}
                      </code>
                      <button
                        onClick={() => {
                          const conversions = { ...spec.conversions };
                          delete conversions[key];
                          modify({ conversions });
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </details>
              )}
              {!spec.policy && (
                <>
                  <div className="rt-actions">
                    {available
                      .filter(
                        (s) =>
                          canPick(s) || spec.sources.some((x) => x.id === s.id),
                      )
                      .map((s) => (
                        <label className="rt-check" key={s.id}>
                          <input
                            type="checkbox"
                            checked={spec.sources.some((x) => x.id === s.id)}
                            onChange={(e) =>
                              modify({
                                resolutions: "",
                                sources: e.target.checked
                                  ? [...spec.sources, { id: s.id, items: [] }]
                                  : spec.sources.filter((x) => x.id !== s.id),
                              })
                            }
                          />
                          {s.name}
                        </label>
                      ))}
                  </div>
                  {spec.sources.map(({ id, items }, i) => {
                    const source = store.sources.items.find((x) => x.id === id);
                    return (
                      <div key={id} className="rt-group">
                        <div className="rt-bar">
                          <div className="rt-actions">
                            <Order
                              index={i}
                              count={spec.sources.length}
                              move={(d) =>
                                modify({
                                  sources: shift(spec.sources, i, d),
                                  resolutions: "",
                                })
                              }
                            />
                            <b>
                              {i + 1}.{" "}
                              {source?.name ||
                                t("来源不可用", "Unavailable source")}
                            </b>
                            <code>{source?.summary.commit.slice(0, 8)}</code>
                          </div>
                          {source?.enabled ? (
                            <Button
                              variant="outline"
                              onClick={() => pick(source)}
                            >
                              <Plus />
                              {t("选择集合", "Add sets")}
                            </Button>
                          ) : (
                            <Button
                              variant="outline"
                              onClick={() =>
                                modify({
                                  sources: spec.sources.filter(
                                    (x) => x.id !== id,
                                  ),
                                })
                              }
                            >
                              {t("移除引用", "Remove reference")}
                            </Button>
                          )}
                        </div>
                        {!source?.enabled && (
                          <p className="rt-alert">
                            {t(
                              "来源不可用，下发已阻止。",
                              "Source unavailable. Delivery blocked.",
                            )}
                          </p>
                        )}
                        {items.map((item, j) => {
                          const patch = (fields: Partial<typeof item>) =>
                            update(
                              i,
                              items.map((x, k) =>
                                j === k ? { ...x, ...fields } : x,
                              ),
                            );
                          return item.path
                            .toLowerCase()
                            .includes(q.toLowerCase()) ? (
                            <div key={item.path} className="rt-rule rt-binding">
                              <Order
                                index={j}
                                count={items.length}
                                move={(d) => update(i, shift(items, j, d))}
                              />
                              <code title={item.path}>{item.path}</code>
                              <Target
                                spec={spec}
                                advertising={mi}
                                value={item.target}
                                change={(target) => patch({ target })}
                              />
                              <input
                                type="checkbox"
                                aria-label={t("启用集合", "Enable set")}
                                checked={item.enabled}
                                onChange={(e) =>
                                  patch({ enabled: e.target.checked })
                                }
                              />
                              <button
                                aria-label={t("移除", "Remove")}
                                onClick={() =>
                                  update(
                                    i,
                                    items.filter((x) => x !== item),
                                  )
                                }
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          ) : null;
                        })}
                      </div>
                    );
                  })}
                </>
              )}
              <div className="rt-bar">
                <Badge>{mi ? "MATCH" : "FINAL"}</Badge>
                <strong>{t("最终兜底", "Final route")}</strong>
                <Target
                  spec={spec}
                  value={spec.terminal}
                  change={(terminal) => modify(terminalRoute(spec, terminal))}
                />
              </div>
            </fieldset>
          </div>
          <div className="rt-card">
            <div className="rt-tools rt-bar">
              <h2>{t("策略组与默认出口", "Policy destinations")}</h2>
              <SlidersHorizontal size={16} />
            </div>
            <GroupSummary spec={spec} pick={jump} />
            {!spec.proxyGroups && (
              <fieldset
                disabled={!write || busy}
                className="rt-pad rt-stack-sm"
              >
                {planPolicies(spec).map((k) => (
                  <label className="rt-matrix" key={k}>
                    <span>{labels[k] ?? k}</span>
                    <select
                      value={spec.targets[k] || ""}
                      onChange={(e) => {
                        const targets = { ...spec.targets };
                        if (e.target.value) targets[k] = e.target.value;
                        else delete targets[k];
                        modify({ targets });
                      }}
                    >
                      <option value="">
                        {labels[defaultTarget(k, spec)] ??
                          defaultTarget(k, spec)}{" "}
                        · {t("默认", "Default")}
                      </option>
                      {exits.map((x) => (
                        <option key={x} value={x}>
                          {labels[x] ?? x}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <small>
                  {t(
                    spec.policy
                      ? "双源组合共用业务出口，节点按名称识别地区。"
                      : "来源同名的策略组分别生成，节点按名称识别地区。",
                    spec.policy
                      ? "The template shares policy targets across sources. Node names determine regions."
                      : "Each source gets separate groups. Node names determine the region.",
                  )}
                </small>
              </fieldset>
            )}
          </div>
        </div>
      </div>
      {picking && (
        <Panel
          title={picking.name}
          close={() => {
            pick(undefined);
            replace("");
            warnPicker("");
          }}
        >
          {pickerError && (
            <p role="alert" className="rt-alert">
              {pickerError}
            </p>
          )}
          <Catalog
            s={picking}
            dns={spec.distribution?.dns.some(
              (p) => spec.distribution?.aliases[p] === replacing,
            )}
            choose={(row) => {
              if (spec.distribution) {
                try {
                  if (combining && replacing) {
                    const list = spec.distribution.combine?.[replacing] ?? [];
                    if (
                      list.some(
                        (x) => x.sourceId === picking.id && x.path === row.path,
                      ) ||
                      spec.sources.some(
                        (s) =>
                          s.id === picking.id &&
                          s.items.some(
                            (i) =>
                              spec.distribution?.aliases[i.path] ===
                                replacing &&
                              i.path.replace(/^dns\//, "") === row.path,
                          ),
                      )
                    )
                      throw Error();
                    modify(
                      ingredients(spec, replacing, [
                        ...list,
                        {
                          sourceId: picking.id,
                          path: row.path,
                          pin: row.sha256,
                        },
                      ]),
                    );
                  } else
                    modify(
                      replacing
                        ? replaceSet(spec, replacing, picking, row)
                        : appendSet(spec, picking, row),
                    );
                } catch {
                  warnPicker(
                    t(
                      "该路径已使用，请选择另一个集合。",
                      "Path already in use. Choose a different set.",
                    ) +
                      " " +
                      row.path,
                  );
                  return;
                }
                warnPicker("");
                replace("");
                pick(undefined);
                return;
              }
              const i = spec.sources.findIndex((x) => x.id === picking.id);
              const items = spec.sources[i].items;
              if (items.some((x) => x.path === row.path)) {
                warnPicker(
                  t(
                    "该路径已使用，请选择另一个集合。",
                    "Path already in use. Choose a different set.",
                  ) +
                    " " +
                    row.path,
                );
                return;
              }
              warnPicker("");
              update(i, [
                ...items,
                {
                  path: row.path,
                  target: initialTarget(spec),
                  enabled: true,
                },
              ]);
              pick(undefined);
            }}
          />
        </Panel>
      )}
    </>
  );
}

// A change in authorization invalidates the editor containing the previous
// projection. Ordinary refreshes and temporary delivery failures keep edits.
function hiddenReferences(spec: Spec) {
  if (!spec.proxyGroups) return "";
  if (!spec.groupSubscription) return "unbound";
  return spec.proxyGroups
    .flatMap((g) =>
      g.members.flatMap((m, i) =>
        m.kind === "node" && !m.nodeId ? [g.id + ":" + i] : [],
      ),
    )
    .join(",");
}

export function Plans({
  gate,
  store,
  issue,
}: {
  store: Store;
  issue: (id: number) => void;
  gate: (id: number) => void;
}) {
  const [presentation, report] = useState<{
    id: number;
    revision: number;
    health?: Health;
  }>();
  const { query, navigate } = useHistoryNavigation();
  const addButton = useRef<HTMLButtonElement>(null);
  const fresh = query.get("plan") === "new" && store.sources.write;
  const id = fresh ? 0 : Number(query.get("plan")) || undefined;
  const select = (value: number) => {
    if (value === p?.id) return;
    navigate({
      tab: "plans",
      plan: value ? String(value) : "new",
      pg: "",
      view: value ? query.get("view") || "" : "",
    });
  };
  const saved = (value: number) =>
    navigate({ tab: "plans", plan: String(value), pg: "" }, true);
  const p = fresh
    ? blank(
        store.sources.groups[0] ||
          store.plans[0]?.group ||
          (store.sources.admin ? "default" : ""),
      )
    : id
      ? store.plans.find((x) => x.id === id)
      : store.plans[0];
  const previous = useRef(p?.id);
  useEffect(() => {
    if (previous.current !== undefined && !p) addButton.current?.focus();
    previous.current = p?.id;
    if (!p) document.title = t("分流规则", "Proxy routing") + " · Server Hub";
  }, [p]);
  return (
    <>
      <div className="rt-bar">
        <h2>
          <Layers3 size={17} /> {t("业务方案", "Routing plans")}
        </h2>
        {store.sources.write && (
          <Button
            ref={addButton}
            variant="outline"
            disabled={fresh}
            onClick={() => select(0)}
          >
            <Plus />
            {t("新建方案", "New plan")}
          </Button>
        )}
      </div>
      <div className="rt-tiles">
        {store.plans.map((item) => (
          <button
            key={item.id}
            className={"rt-tile" + (item.id === p?.id ? " is-current" : "")}
            onClick={() => select(item.id)}
          >
            <div className="rt-bar">
              <strong>{item.name}</strong>
              <Badge>
                {item.spec.client === "mihomo" ? "Mihomo" : "Shadowrocket"}
              </Badge>
            </div>
            <Status
              health={
                store.sources.write &&
                item.id === p?.id &&
                presentation?.id === item.id &&
                presentation.revision === item.revision
                  ? presentation.health
                  : item.health
              }
            />
            <div className="rt-actions">
              <code>{item.group}</code>
              <Badge>
                {item.spec.sources.length} {t("个来源", "sources")}
              </Badge>
              <small>
                {modes[item.spec.mode]} · {t("修订", "Rev.")} {item.revision}
              </small>
              {!item.enabled && <Badge>{t("停用", "Disabled")}</Badge>}
              {item.conflicts.length > 0 && (
                <Badge tone="warn">{t("来源异常", "Check source")}</Badge>
              )}
            </div>
          </button>
        ))}
      </div>
      {p && !store.sources.write ? (
        <ReadPlan key={p.id + ":" + p.revision} plan={p} store={store} />
      ) : p ? (
        <Workbench
          report={report}
          gate={gate}
          key={
            p.id + ":" + store.sources.merged + ":" + hiddenReferences(p.spec)
          }
          store={store}
          initial={p}
          issue={issue}
          select={saved}
        />
      ) : (
        <div className="rt-empty rt-card">
          {id
            ? t(
                "无法打开此方案，请选择可用方案。",
                "This plan is unavailable. Choose another.",
              )
            : t(
                "先创建方案，选择一个或多个已验证的来源。",
                "Create a plan and choose one or more verified sources.",
              )}
        </div>
      )}
    </>
  );
}
