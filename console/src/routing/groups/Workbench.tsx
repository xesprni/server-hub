import { newKey } from "../model";
import { useEffect, useState, useRef } from "react";
import {
  ChevronRight,
  Layers3,
  Plus,
  Pencil,
  Trash2,
  Settings2,
  RotateCcw,
  Save,
  Eye,
} from "lucide-react";
import { txt as t } from "../../locale";
import { Button } from "../../ui/button";
import { Badge, Panel, Order, shift } from "../Common";
import { Status } from "../Status";
import { routing } from "../transport";
import {
  clientName,
  errorText,
  type Plan,
  type Store,
  type Spec,
  type Preview,
} from "../model";
import {
  types,
  children,
  parents,
  uses,
  templates,
  problem,
  filter,
  type Group,
  type GroupKind,
  type Caps,
  type NodeOption,
} from "./schema";
import { Issues } from "./Issues";
import { MemberList } from "./MemberList";
import { Chain } from "./Members";
import { ProbeFields } from "./Probe";
import "./groups.css";

type Props = {
  store: Store;
  plan: Plan;
  preview?: Preview;
  modify?: (v: Partial<Spec>) => void;
  onSave?: () => void;
  onIssue?: () => void;
  focus: string;
  pick: (s: string) => void;
  rules: () => void;
  diagnose: () => void;
  busy?: boolean;
  stale?: boolean;
  failure?: string;
};
export function Switch({
  groups,
  show,
  view,
}: {
  groups: number;
  show: boolean;
  view: (s: boolean) => void;
}) {
  return (
    <div className="rt-segment pg-switch">
      <button type="button" aria-pressed={!show} onClick={() => view(false)}>
        {t("来源组合与规则", "Sources & rules")}
      </button>
      <button type="button" aria-pressed={show} onClick={() => view(true)}>
        <Layers3 size={15} /> {t("策略组", "Policy groups")} ({groups})
      </button>
    </div>
  );
}
export function GroupSummary({
  spec,
  pick,
}: {
  spec: Spec;
  pick: (s: string) => void;
}) {
  return (
    <div className="rt-pad rt-stack-sm">
      {(spec.proxyGroups || templates(spec)).map((g) => (
        <button
          key={g.id}
          className="rt-bar pg-jump"
          onClick={() => pick(g.id)}
        >
          <b>{g.name}</b>
          <small>
            {types[g.type]} <ChevronRight size={13} />
          </small>
        </button>
      ))}
    </div>
  );
}

export function Workbench({
  store,
  plan,
  preview,
  modify,
  onSave,
  onIssue,
  focus,
  pick,
  rules,
  diagnose,
  busy,
  stale,
  failure,
}: Props) {
  const spec = plan.spec,
    write = !!modify,
    canBind = write && store.sources.merged,
    mi = spec.client === "mihomo";
  const [options, setOptions] = useState<
    { id: number; name: string; nodes: number }[]
  >([]);
  const [nodes, setNodes] = useState<NodeOption[]>([]),
    [caps, setCaps] = useState<Caps>();
  const [error, fail] = useState("");
  const [modal, open] = useState(""),
    [name, rename] = useState("");
  const [category, filterBy] = useState("all");
  const title = useRef<HTMLHeadingElement>(null);
  const base = templates(spec),
    groups = spec.proxyGroups || base,
    custom = !!spec.proxyGroups;
  const graph = preview?.groupResolution;
  // Only the current preview can attest to the effective membership. A
  // read-only reviewer does not need the editor's subscription catalogue.
  const verified =
    preview?.health?.access === "verified" && graph?.authorized === true;
  const denied = write ? !canBind : preview?.health?.access === "denied";
  const selected = groups.find((g) => g.id === focus) || groups[0];
  const go = (id: string) => {
    pick(id);
    open("");
    filterBy("all");
    requestAnimationFrame(() => {
      title.current?.focus({ preventScroll: true });
      title.current?.scrollIntoView({ block: "nearest" });
    });
  };
  const g = selected,
    current = graph?.groups.find((x) => x.id === g?.id);
  const ids = new Set(base.map((x) => x.id));
  const incoming = g ? parents(groups, g.id) : [],
    refs = g ? uses(spec, g.id) : [];
  const update = (list: Group[]) =>
    modify?.({ proxyGroups: list, targets: {} });
  const patch = (value: Partial<Group>) =>
    update(groups.map((x) => (x === g ? { ...g, ...value } : x)));
  const refresh = JSON.stringify([
    spec.groupSubscription,
    canBind,
    store.epoch,
    graph?.authorized,
  ]);
  useEffect(() => {
    const c = new AbortController();
    setCaps(undefined);
    routing
      .capabilities(spec.client, c.signal)
      .then((x) => {
        if (!c.signal.aborted) setCaps(x);
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(errorText(e));
      });
    return () => c.abort();
  }, [spec.client]);
  useEffect(() => {
    const c = new AbortController();
    setNodes([]);
    setOptions([]);
    fail("");
    if (canBind && plan.group) {
      Promise.all([
        routing.eligible(plan.group, c.signal),
        spec.groupSubscription
          ? routing.choices(plan.group, spec.groupSubscription, c.signal)
          : Promise.resolve([]),
      ])
        .then(([o, n]) => {
          if (!c.signal.aborted) {
            setOptions(o);
            setNodes(n[0]?.options || []);
          }
        })
        .catch((e) => {
          if (!c.signal.aborted) fail(errorText(e));
        });
    }
    return () => c.abort();
  }, [refresh, plan.group]);
  const capability = caps?.types[g?.type];
  const writable = write && custom && !stale;
  const valid = !!(preview?.valid || preview?.canSave) && !stale && !busy;
  const legacy = custom ? null : (
    <div className="rt-box rt-stack-sm">
      <b>{t("沿用原方案模式", "Legacy routing mode")}</b>
      <small>
        {t(
          "目录展示建议副本。启用独立编辑后将重新组织原来的来源出口；需绑定授权订阅，校验并保存后生效。",
          "The directory shows a proposed copy. Enabling group editing rebuilds legacy destinations for this plan. Bind a subscription, validate and save to activate.",
        )}
      </small>
      {write && (
        <Button variant="outline" onClick={() => open("enable")}>
          {t("启用独立策略组", "Enable group editing")}
        </Button>
      )}
    </div>
  );
  const visible = groups.filter(
    (x) =>
      category === "all" ||
      (category === "template" && ids.has(x.id)) ||
      (category === "custom" && !ids.has(x.id)) ||
      (category === "errors" && graph?.errors.some((e) => e.group === x.id)),
  );
  const removeBlocked = !!refs.length || !!incoming.length;
  const nameInvalid =
    !name.trim() ||
    name.trim().length > 64 ||
    !/^[\p{L}\p{N} _.·-]+$/u.test(name.trim()) ||
    /^(direct|reject|pass|compatible|proxy|global|match|reject-drop|advertising|reject-no-drop)$/i.test(
      name.trim(),
    ) ||
    groups.some(
      (x) =>
        x.name.toLowerCase() === name.trim().toLowerCase() &&
        (modal === "create" || x !== g),
    ) ||
    nodes.some(
      (n) => (n.name + "-" + n.id).toLowerCase() === name.trim().toLowerCase(),
    );
  const titles: Record<string, string> = {
    create: t("新建策略组", "New policy group"),
    rename: t("重命名", "Rename"),
    remove: removeBlocked
      ? t("该组仍被引用", "Group is referenced")
      : t("删除策略组", "Delete group"),
    enable: t("启用独立策略组", "Enable group editing"),
    restore: t("还原模板", "Restore template"),
    defaults: t("方案默认测速", "Default health checks"),
  };
  return (
    <div className="pg-work rt-stack">
      <div className="pg-concepts">
        {[
          [t("业务组 · 权限边界", "Business group · access"), plan.group],
          [
            t("规则集 · 匹配条件", "Rule sets · matches"),
            String(spec.sources.reduce((n, s) => n + s.items.length, 0)),
          ],
          [
            t("策略组 · 出口编排", "Policy groups · destinations"),
            groups.length + "/64",
          ],
        ].map(([k, v]) => (
          <div key={k} className="rt-box rt-bar">
            <b>{k}</b>
            <Badge>{v}</Badge>
          </div>
        ))}
      </div>
      {legacy}
      <div className="rt-card rt-pad rt-stack-sm">
        <div className="rt-bar">
          {writable && canBind ? (
            <label className="pg-inline">
              {t("节点授权订阅", "Authorized subscription")}
              <select
                aria-label={t("节点授权订阅", "Authorized subscription")}
                value={spec.groupSubscription || ""}
                onChange={(e) =>
                  modify?.({
                    groupSubscription: Number(e.target.value) || null,
                  })
                }
              >
                <option value="">{t("请选择", "Choose")}</option>
                {!!spec.groupSubscription &&
                  !options.some((s) => s.id === spec.groupSubscription) && (
                    <option disabled value={spec.groupSubscription}>
                      {t("已绑定 · 暂不可用", "Bound · currently unavailable")}
                    </option>
                  )}
                {options.map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.name} · {s.nodes} {t("节点", "nodes")}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <b>
              {write && !canBind
                ? t("没有订阅权限", "No subscription access")
                : t("方案修订 ", "Revision ") + plan.revision}
            </b>
          )}
          <div className="rt-actions">
            {writable && (
              <>
                {!spec.distribution && (
                  <Button variant="ghost" onClick={() => open("restore")}>
                    <RotateCcw />
                    {t("还原模板", "Restore template")}
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled={!caps}
                  onClick={() => open("defaults")}
                >
                  <Settings2 />
                  {titles.defaults}
                </Button>
              </>
            )}
            <Button variant="outline" onClick={diagnose}>
              <Eye />
              {t("诊断预览", "Diagnostics")}
            </Button>
            {write && custom && (
              <Button disabled={!valid} onClick={onSave}>
                <Save />
                {t("保存方案", "Save plan")}
              </Button>
            )}
            {onIssue && (
              <Button
                variant="outline"
                disabled={!valid || !plan.enabled}
                onClick={onIssue}
              >
                {t("下发", "Issue")}
              </Button>
            )}
          </div>
        </div>
        <small>
          {!denied
            ? t(
                "地区按节点名称推断。授权、到期与配额由服务端复核。",
                "Regions inferred from names. The server verifies access, expiry and quota.",
              )
            : t(
                "没有订阅权限。实际节点与命中已隐藏。",
                "Subscription access required. Nodes and matches are hidden.",
              )}
        </small>
        {error && <p className="rt-alert">{error}</p>}
      </div>
      {custom && (
        <section
          className={"pg-state rt-stack-sm " + (valid ? "" : "pg-block")}
          role="status"
        >
          {!preview || stale ? (
            <b>
              {stale
                ? t("修订冲突", "Revision conflict")
                : failure || t("等待整案校验", "Checking the entire plan")}
            </b>
          ) : (
            <>
              <Status health={preview.health} detail />
              {graph && (
                <div className="rt-actions">
                  <b>
                    {!graph.authorized && graph.structureValid
                      ? t("仅校验组定义", "Definitions only")
                      : graph.structureValid
                        ? t("组结构有效", "Group structure valid")
                        : t("组结构异常", "Group structure invalid")}
                  </b>
                  <small>
                    {t("深度 ", "Depth ")}
                    {graph.depth}/8 · {t("筛选提示 ", "Filter warnings ")}
                    {graph.authorized ? graph.warnings : "—"}
                  </small>
                </div>
              )}
              <Issues layout={graph} jump={go} />
              {!valid && canBind && (
                <p>
                  {t(
                    "当前编辑仅保留在本页。无法保存或签发，已生效版本保持不变。",
                    "Edits remain on this page. Saving and issuance are blocked. The active revision is unchanged.",
                  )}
                </p>
              )}
              {write &&
                !!(
                  preview.unresolved ||
                  preview.unsupported ||
                  preview.reviewProof ||
                  !plan.name.trim() ||
                  !spec.sources.length
                ) && (
                  <Button variant="outline" onClick={rules}>
                    {t("返回规则处理", "Review rules")}
                  </Button>
                )}
            </>
          )}
        </section>
      )}
      <div className="pg-layout">
        <aside className="pg-directory rt-card rt-pad rt-stack-sm">
          <div className="rt-bar">
            <h3>{t("策略组目录", "Group directory")}</h3>
            {writable && (
              <Button
                disabled={groups.length >= 64}
                onClick={() => {
                  rename("");
                  open("create");
                }}
              >
                <Plus />
                {t("新增", "New")}
              </Button>
            )}
          </div>
          <div className="rt-actions pg-filters">
            {[
              ["all", t("全部", "All")],
              ["template", t("模板", "Template")],
              ["custom", t("自定义", "Custom")],
              ["errors", t("异常", "Issues")],
            ].map(([k, v]) => (
              <button
                key={k}
                aria-pressed={category === k}
                onClick={() => filterBy(k)}
              >
                {v}
              </button>
            ))}
          </div>
          <select
            className="pg-mobile"
            aria-label={t("选择策略组", "Choose group")}
            value={g?.id}
            onChange={(e) => go(e.target.value)}
          >
            {groups.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          <div className="pg-list">
            {visible.map((x) => (
              <button
                className="pg-dir-item"
                aria-current={g === x}
                key={x.id}
                onClick={() => go(x.id)}
              >
                <span className="rt-bar">
                  <b>{x.name}</b>
                  {x.disabled && <Badge>{t("停用", "Disabled")}</Badge>}
                  {graph?.errors.some((e) => e.group === x.id) && (
                    <Badge tone="warn">!</Badge>
                  )}
                </span>
                <small>
                  {types[x.type]} · ↑{parents(groups, x.id).length} ↓
                  {children(x).length}
                </small>
              </button>
            ))}
          </div>
        </aside>
        {g && capability && caps && (
          <div className="rt-card rt-pad rt-stack pg-body">
            <div className="rt-bar">
              <h2 ref={title} tabIndex={-1}>
                {g.name}
              </h2>
              <Badge>
                {ids.has(g.id)
                  ? t("模板副本", "Template copy")
                  : t("自定义", "Custom")}
              </Badge>
              {writable && (
                <div className="rt-actions">
                  <Order
                    index={groups.indexOf(g)}
                    count={groups.length}
                    move={(delta) =>
                      update(shift(groups, groups.indexOf(g), delta))
                    }
                  />
                  <label className="rt-check">
                    <input
                      type="checkbox"
                      checked={!g.disabled}
                      disabled={!g.disabled && removeBlocked}
                      onChange={(e) => patch({ disabled: !e.target.checked })}
                    />
                    {t("启用组", "Enable group")}
                  </label>
                  <Button
                    variant="outline"
                    onClick={() => {
                      rename(g.name);
                      open("rename");
                    }}
                  >
                    <Pencil />
                    {titles.rename}
                  </Button>
                  <Button variant="outline" onClick={() => open("remove")}>
                    <Trash2 />
                    {t("删除组", "Delete")}
                  </Button>
                </div>
              )}
            </div>
            <div className="rt-bar">
              <b>1 · {t("策略类型", "Policy type")}</b>
              <Badge>{clientName(spec.client)}</Badge>
            </div>
            <div className="pg-types">
              {(Object.keys(types) as GroupKind[]).map((k) => (
                <button
                  key={k}
                  disabled={!writable}
                  aria-pressed={k === g.type}
                  onClick={() => patch({ type: k })}
                >
                  <b>{types[k]}</b>
                  <small>
                    {
                      {
                        select: t(
                          "手动切换，保留成员顺序",
                          "Ordered manual switching",
                        ),
                        "url-test": t(
                          "按测试结果选择低延迟节点",
                          "Prefer the fastest response",
                        ),
                        fallback: t(
                          "按顺序尝试可用线路",
                          "Try available members in order",
                        ),
                        "load-balance": mi
                          ? "consistent-hashing"
                          : t(
                              "相同域名保持节点",
                              "Same domain stays on one node",
                            ),
                      }[k]
                    }
                  </small>
                </button>
              ))}
            </div>
            {!mi && (
              <small>
                {t(
                  "Shadowrocket 未真机实测。当前仅验证手动父组嵌套；自动组限制为节点。",
                  "Shadowrocket is untested on device. Only manual parents support nesting in this release. Automatic groups accept nodes only.",
                )}
              </small>
            )}
            <b>2 · {t("引用链和有序成员", "References and ordered members")}</b>
            {spec.distribution && (
              <label className="rt-check">
                <input
                  type="checkbox"
                  disabled={!writable}
                  checked={!!g.includeAll}
                  onChange={(e) => patch({ includeAll: e.target.checked })}
                />
                {t(
                  "客户端包含全部节点并应用末项名称正则",
                  "Include all nodes and apply the final name regex in the client",
                )}
              </label>
            )}
            {mi && g.includeAll && (
              <small>
                {t(
                  "Mihomo 先列固定出口，再按导出的完整节点名称排序。筛选后没有成员时拒绝连接。",
                  "Mihomo lists fixed exits first, then nodes by exported name. Empty matches fall back to REJECT.",
                )}
              </small>
            )}
            <Chain
              spec={spec}
              current={g}
              pick={go}
              results={verified ? graph.groups : []}
            />
            <MemberList
              key={g.id + g.type}
              groups={groups}
              g={g}
              patch={writable ? patch : undefined}
              nodes={canBind ? nodes : []}
              cap={capability}
              resolved={verified ? current : undefined}
            />
            <b>3 · {t("测速与健康检查", "Health checks")}</b>
            <ProbeFields
              value={g.probe}
              caps={caps}
              kind={g.type}
              defaults={spec.groupDefaults}
              change={writable ? (value) => patch({ probe: value }) : undefined}
            />
            <b>4 · {t("解析与下发", "Resolution and delivery")}</b>
            <small>
              {t(
                "仅规则不含节点、测速或出口。合并配置使用以下成员次序。",
                "Rules-only files omit nodes, probes and destinations. Merged configurations use the order below.",
              )}
            </small>
            {preview?.groupPreview && verified && (
              <pre className="rt-order-code">{preview.groupPreview}</pre>
            )}
          </div>
        )}
      </div>
      {modal && write && (
        <Panel title={titles[modal]} close={() => open("")} drawer={false}>
          {modal === "defaults" && caps ? (
            <ProbeFields
              value={spec.groupDefaults || {}}
              caps={caps}
              change={(groupDefaults) => modify?.({ groupDefaults })}
            />
          ) : (
            <>
              {["create", "rename"].includes(modal) && (
                <label>
                  {t("显示名称", "Display name")}
                  <input
                    autoFocus
                    value={name}
                    onChange={(e) => rename(e.target.value)}
                  />
                  {nameInvalid && name && (
                    <small className="pg-danger">
                      {problem("invalid-name")}
                    </small>
                  )}
                </label>
              )}
              {["rename", "remove"].includes(modal) && (
                <>
                  <p>
                    {t("上级组", "Parents")} {incoming.length} ·{" "}
                    {t("规则与兜底", "Rule references")} {refs.length}
                  </p>
                  {incoming.map((x) => (
                    <button
                      className="pg-ref"
                      key={x.id}
                      onClick={() => go(x.id)}
                    >
                      {x.name}
                    </button>
                  ))}
                  {refs.map((v, i) => (
                    <code key={i}>{v}</code>
                  ))}
                  {modal === "rename" && (
                    <p>
                      {t(
                        "仅修改名称。所有引用将自动使用新名称。",
                        "References and exports will follow the new display name.",
                      )}
                    </p>
                  )}
                </>
              )}
              {["enable", "restore"].includes(modal) && (
                <>
                  <p>
                    {t(
                      "只影响本方案，恢复建议副本并重新校验。自定义组和已修改的成员、测速设置会被替换。",
                      "Only this plan changes. Rebuild the proposed groups and replace edited membership and probe settings.",
                    )}
                  </p>
                  <p>{groups.map((x) => x.name).join(" · ")}</p>
                </>
              )}
              {modal === "remove" && removeBlocked ? (
                <>
                  <p className="rt-alert">
                    {t(
                      "请先解除或改绑上述引用，再删除此组。",
                      "Remove or reassign the references above before deleting this group.",
                    )}
                  </p>
                  <Button variant="outline" autoFocus onClick={() => open("")}>
                    {t("知道了", "Got it")}
                  </Button>
                </>
              ) : (
                <>
                  {modal === "restore" && (
                    <Button autoFocus onClick={() => open("")}>
                      {t("继续编辑", "Keep editing")}
                    </Button>
                  )}
                  <Button
                    variant={modal === "restore" ? "destructive" : "default"}
                    disabled={
                      ["create", "rename"].includes(modal) && nameInvalid
                    }
                    onClick={() => {
                      if (modal === "create") {
                        const id = "pg-" + newKey();
                        update([
                          ...groups,
                          {
                            id,
                            name: name.trim(),
                            type: "select",
                            members: [filter()],
                            probe: {},
                          },
                        ]);
                        go(id);
                      } else if (modal === "rename")
                        patch({ name: name.trim() });
                      else if (modal === "remove") {
                        update(groups.filter((x) => x.id !== g.id));
                        pick("");
                      } else {
                        modify?.({
                          proxyGroups: base,
                          groupDefaults: {},
                          targets: {},
                        });
                        pick("");
                      }
                      open("");
                    }}
                  >
                    {modal === "restore"
                      ? t("放弃更改并还原", "Discard changes and restore")
                      : t("确认", "Confirm")}
                  </Button>
                </>
              )}
            </>
          )}
        </Panel>
      )}
    </div>
  );
}
