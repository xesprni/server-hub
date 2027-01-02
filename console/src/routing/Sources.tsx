import { routingCredits } from "../../../shared/web/routingCredits";
import { useAccess } from "../shell/Access";
import { routingReturn } from "./useHistoryNavigation";
import { useEffect, useState } from "react";
import {
  GitBranch,
  History,
  RefreshCw,
  Plus,
  Pencil,
  Trash,
  ShieldCheck,
  ArrowRight,
} from "lucide-react";
import { txt as t } from "../locale";
import { Button, ButtonLabel } from "../ui/button";
import { useImpact } from "./Impact";
import {
  n,
  period,
  periods,
  when,
  issueText,
  type Origin,
  type Source,
  type Store,
} from "./model";
import { Badge, SourceBadge, Panel, useWork } from "./Common";
import { routing } from "./transport";

const names = {
  v2fly: "V2Fly · data",
  routeviews: "RouteViews · BGP",
  meta: "MetaCubeX · geo",
  classical: "Classical · LIST / YAML",
  publication: t("旧发布目录 · 需改绑", "Retired catalog · rebind"),
  domains: "Domain list",
  cidr: "IP · CIDR",
  clash: "Clash · LIST",
  china: "ChinaMax · Domain",
  dnsmasq: "dnsmasq",
  tracker: "Tracker hosts",
  autoproxy: "AutoProxy · DNS",
  hosts: "Hosts",
};
const presets: Origin[] = [
  {
    adapter: "routeviews",
    repo: "api.routeviews.org/guest",
    reference: "live",
    path: "asn/15169",
  },
  {
    adapter: "v2fly",
    repo: "v2fly/domain-list-community",
    path: "data",
    reference: "master",
  },
  {
    adapter: "meta",
    repo: "MetaCubeX/meta-rules-dat",
    path: "geo",
    reference: "meta",
  },
  { adapter: "classical", repo: "", path: "rules", reference: "main" },
];
function Frequency({
  value,
  change,
}: {
  value: number;
  change: (n: number) => void;
}) {
  return (
    <select
      aria-label={t("同步周期", "Sync schedule")}
      value={value}
      onChange={(e) => change(+e.target.value)}
    >
      {periods.map((h) => (
        <option key={h} value={h}>
          {period(h)}
        </option>
      ))}
    </select>
  );
}
function Editor({
  current,
  store,
  close,
}: {
  current?: Source;
  store: Store;
  close: () => void;
}) {
  const [origin, setOrigin] = useState<Origin>(current?.origin || presets[1]),
    [name, setName] = useState(current?.name || ""),
    [group, setGroup] = useState(
      current?.group ||
        (store.sources.admin ? "*" : store.sources.groups[0] || ""),
    ),
    [hours, setHours] = useState(current?.intervalHours || 0);
  const [draft, setDraft] = useState<Source>(),
    [pending, setPending] = useState(0);
  const { apply, dialog } = useImpact(),
    { run, busy, notice } = useWork();
  useEffect(() => {
    if (!pending) return;
    let active = true;
    const c = new AbortController();
    let timer = 0;
    const poll = async () => {
      try {
        const s = await routing.validation(pending, c.signal);
        if (!active) return;
        if (s.state === "syncing") {
          timer = window.setTimeout(poll, 1500);
          return;
        }
        setDraft(s);
        setPending(0);
      } catch {
        if (active) {
          setPending(0);
          setDraft(undefined);
          void run(async () => {
            throw Error();
          });
        }
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
      c.abort();
    };
  }, [pending]);
  const validate = () =>
    run(async () => {
      setDraft(undefined);
      const d = await routing.validate(name, group, origin, hours);
      setPending(d.id);
    });
  return (
    <Panel
      title={
        current ? t("编辑上游", "Edit source") : t("添加上游", "Add source")
      }
      close={close}
    >
      {dialog}
      <fieldset
        className="rt-stack"
        disabled={busy || !!pending}
        onChange={() => setDraft(undefined)}
      >
        <label>
          {t("来源名称", "Name")}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("输入易于识别的名称", "A recognizable name")}
          />
        </label>
        <label>
          {t("原生格式", "Native format")}
          <select
            value={origin.adapter}
            onChange={(e) =>
              setOrigin(
                presets.find((p) => p.adapter === e.target.value) ?? {
                  ...origin,
                  compose: undefined,
                  adapter: e.target.value as Origin["adapter"],
                },
              )
            }
          >
            {(Object.keys(names) as Origin["adapter"][])
              .filter((a) => a !== "publication" || origin.adapter === a)
              .map((adapter) => (
                <option
                  key={adapter}
                  value={adapter}
                  disabled={adapter === "publication"}
                >
                  {names[adapter]}
                </option>
              ))}
          </select>
        </label>
        {["meta", "v2fly"].includes(origin.adapter) && (
          <label className="rt-check">
            <input
              type="checkbox"
              checked={!!origin.compose}
              onChange={(e) =>
                setOrigin({ ...origin, compose: e.target.checked || undefined })
              }
            />
            {t(
              "为默认分流生成集合（需完整原始目录）",
              "Build collections for default plans (complete native tree required)",
            )}
          </label>
        )}
        <label>
          {origin.adapter === "routeviews"
            ? t("观测接口", "Route collector")
            : t("公开 GitHub 仓库", "Public GitHub repository")}
          <input
            disabled={origin.adapter === "routeviews"}
            value={origin.repo}
            placeholder="owner/repo"
            onChange={(e) => setOrigin({ ...origin, repo: e.target.value })}
          />
        </label>
        <label>
          {origin.adapter === "routeviews"
            ? t("实时观测", "Live observation")
            : t("分支、标签或提交", "Branch, tag or commit")}
          <input
            disabled={origin.adapter === "routeviews"}
            value={origin.reference}
            onChange={(e) =>
              setOrigin({ ...origin, reference: e.target.value })
            }
          />
        </label>
        <label>
          {origin.adapter === "routeviews"
            ? "asn/…"
            : t("规则目录", "Rule directory")}
          <input
            value={origin.path}
            onChange={(e) => setOrigin({ ...origin, path: e.target.value })}
          />
        </label>
        <label>
          {t("授权业务组", "Authorized group")}
          <input
            list="rt-groups"
            value={group}
            onChange={(e) => setGroup(e.target.value)}
          />
        </label>
        {store.sources.admin && (
          <small>
            {t(
              "星号表示向所有业务组开放。",
              "An asterisk allows all business groups.",
            )}
          </small>
        )}
        <label>
          {t("同步周期", "Schedule")}
          <Frequency value={hours} change={setHours} />
        </label>
      </fieldset>
      <p>
        {t(
          "仅支持公开来源，无需提供凭据。验证会核对所选材料，可能需要数分钟。",
          "Only public inputs are supported. Checks require no credentials and may take several minutes.",
        )}
      </p>
      {pending > 0 && (
        <div className="rt-loading">
          {t("正在校验原生文件…", "Checking source files…")}
        </div>
      )}
      {draft?.state === "ready" && (
        <div className="rt-box">
          <Badge tone="good">{t("已验证", "Verified")}</Badge>{" "}
          <code>{draft.summary.commit.slice(0, 12)}</code>
          <p>
            {n(draft.summary.counts.files)} {t("个集合", "sets")} ·{" "}
            {n(draft.summary.counts.rules)} {t("条规则", "rules")} ·{" "}
            {draft.summary.license}
          </p>
          <p>
            {t("小火箭受限集合", "Limited Shadowrocket sets")} ·{" "}
            {draft.summary.counts.limited}
          </p>
        </div>
      )}
      {draft?.state === "failed" && (
        <p className="rt-alert">{issueText(draft.error)}</p>
      )}
      {notice}
      <div className="rt-footer">
        {current && name.trim() && name.trim() !== current.name && (
          <Button
            disabled={busy || !!pending}
            variant="outline"
            onClick={() =>
              run(async () => {
                if (
                  await apply(current, t("仅更新来源名称", "Rename source"), {
                    name: name.trim(),
                  })
                ) {
                  store.reload();
                  close();
                }
              })
            }
          >
            {t("仅保存名称", "Save name only")}
          </Button>
        )}
        <Button
          disabled={busy || !!pending || !name.trim() || !group || !origin.repo}
          variant="outline"
          onClick={validate}
        >
          <ShieldCheck />
          {t("验证来源", "Validate source")}
        </Button>
        <Button
          disabled={busy || draft?.state !== "ready"}
          onClick={() =>
            run(async () => {
              if (!draft) return;
              if (current) {
                if (
                  !(await apply(
                    current,
                    t("应用已验证的新版本", "Apply validated revision"),
                    { validation: draft.id },
                  ))
                )
                  return;
              } else await routing.add(draft.id);
              store.reload();
              close();
            })
          }
        >
          {t("保存并启用版本", "Save verified revision")}
        </Button>
      </div>
    </Panel>
  );
}
export function SourceStrip({
  s,
  history,
  reload,
}: {
  s: Source;
  history?: () => void;
  reload: () => void;
}) {
  const { apply, dialog } = useImpact(),
    { busy, run, notice } = useWork();
  return (
    <div
      className={
        "rt-card rt-strip" + (s.state === "syncing" ? " rt-loading" : "")
      }
    >
      {dialog}
      <div className="rt-bar">
        <div className="rt-stack-sm">
          <div className="rt-actions">
            <GitBranch size={16} />
            <strong>{s.name}</strong>
            <code>{s.origin.repo}</code>
            <Badge>
              {s.origin.adapter === "routeviews"
                ? t("实时 BGP · SHA-256", "Live BGP · SHA-256")
                : /^[0-9a-f]{40}$/.test(s.origin.reference) &&
                    s.origin.reference === s.summary.commit
                  ? t("固定版本", "Pinned")
                  : t("分支或标签 ", "Branch or tag ") +
                    s.origin.reference.slice(0, 32)}
            </Badge>
            {s.summary.commit && (
              <code title={s.summary.commit}>
                @{s.summary.commit?.slice(0, 8)}
              </code>
            )}
            <SourceBadge s={s} />
          </div>
          <small>
            {t("最近成功", "Last success")} {when(s.syncedAt)}
            {" · "}
            {t("上次检查", "Last check")} {when(s.checkedAt)}
            {" · "}
            {s.summary.license}
            {s.summary.detectedLicense && (
              <span> · GitHub SPDX {s.summary.detectedLicense}</span>
            )}
          </small>
        </div>
        <div className="rt-actions">
          {s.canEdit && s.canSchedule !== false ? (
            <Frequency
              value={s.intervalHours}
              change={(intervalHours) =>
                run(async () => {
                  if (await apply(s, period(intervalHours), { intervalHours }))
                    reload();
                })
              }
            />
          ) : (
            <Badge>{period(s.intervalHours)}</Badge>
          )}
          {history && (
            <Button variant="outline" onClick={history}>
              <History />
              {s.canEdit
                ? t("历史与回滚", "History & rollback")
                : t("版本历史", "History")}
            </Button>
          )}
          {s.canEdit && (
            <Button
              disabled={
                busy ||
                !s.enabled ||
                s.state === "syncing" ||
                s.canSync === false
              }
              onClick={() =>
                run(async () => {
                  try {
                    await routing.sync(s.id);
                  } finally {
                    reload();
                  }
                })
              }
            >
              <RefreshCw />
              {t("立即同步", "Sync now")}
            </Button>
          )}
        </div>
      </div>
      {notice}
      {!!s.syncRetryAt && (
        <p role="status" className="rt-alert">
          {t(
            "上游限流，暂停同步至 ",
            "Upstream rate limit. Sync paused until ",
          )}
          {when(s.syncRetryAt)}
        </p>
      )}
      {s.error && (
        <p className="rt-alert">
          {issueText(s.error)}{" "}
          {s.version &&
            !s.summary.referenceOnly &&
            t(
              "继续提供上次成功的版本。",
              "The last verified revision remains active.",
            )}
        </p>
      )}
    </div>
  );
}
export function SourcesPage({ store }: { store: Store }) {
  const { canOpen } = useAccess();
  const [editor, setEditor] = useState<Source | null | undefined>();
  const { apply, dialog } = useImpact(),
    { busy, run, notice } = useWork();
  const { sources } = store;
  const credits = routingCredits(
    sources.items.some(
      ({ origin: o }) =>
        o.repo.toLowerCase() === "gaoyifan/china-operator-ip" &&
        ["china46.txt", "china-rir46.txt"].includes(o.path),
    ),
    sources.items.some((s) => s.origin.adapter === "routeviews"),
  );
  return (
    <>
      <div className="rt-bar">
        <div>
          <h1>{t("上游管理", "Rule sources")}</h1>
          <p>
            {t(
              "各来源独立校验与回滚。关闭定时检查后，当前版本仍可用。",
              "Validate and roll back each source independently. Manual checks keep the active version available.",
            )}
          </p>
        </div>
        <div className="rt-actions">
          {canOpen("routing") && (
            <a href={routingReturn(location.search)}>
              {t("返回分流规则", "Back to routing")}
            </a>
          )}
          {sources.manage && (
            <Button onClick={() => setEditor(null)}>
              <Plus />
              {t("添加上游", "Add source")}
            </Button>
          )}
        </div>
      </div>
      {dialog}
      {notice}
      {editor !== undefined && (
        <Editor
          store={store}
          current={editor ?? undefined}
          close={() => setEditor(undefined)}
        />
      )}
      <div className="rt-summary">
        {[
          [
            t("已启用的来源", "Enabled sources"),
            sources.items.filter((s) => s.enabled).length +
              " / " +
              sources.items.length,
            t("各自同步与回滚", "Independent snapshots"),
          ],
          [
            t("单源异常", "Sync failures"),
            sources.items.length
              ? sources.items.filter((s) => s.error).length
              : "—",
            !sources.items.length
              ? t("尚无来源，待首次同步", "Awaiting first sync")
              : !sources.items.some((s) => s.enabled)
                ? t("尚无启用源", "No active sources")
                : t(
                    "同步失败时保留有效版本",
                    "Last verified version retained on failure",
                  ),
          ],
          [
            t("多源组合方案", "Multi-source plans"),
            store.plans.filter((p) => p.spec.sources.length > 1).length,
            t("支持排序与冲突裁决", "Priority and conflict resolution"),
          ],
          [
            t("已登记的规则集", "Registered rule sets"),
            n(sources.items.reduce((n, s) => n + s.summary.counts.files, 0)),
            t("按源统计，同源编码只计一次", "Counted once per source and set"),
          ],
        ].map(([title, value, hint]) => (
          <div className="rt-card" key={title}>
            <small>{title}</small>
            <strong>{value}</strong>
            <small>{hint}</small>
          </div>
        ))}
      </div>
      {credits.length > 0 && (
        <div className="rt-card rt-pad rt-stack-sm">
          <strong>
            <a
              className="net-notice"
              href="/THIRD_PARTY_NOTICES.md"
              target="_blank"
              rel="noreferrer"
            >
              {t("网络路由数据来源与条款", "Routing data sources and terms")}
            </a>
          </strong>
          <div className="net-credits" lang="en" dir="ltr">
            {credits.map((c) => (
              <div key={c.name}>
                <a
                  className="net-mark"
                  href={c.url}
                  rel="noreferrer"
                  target="_blank"
                >
                  <img alt={c.name} src={c.image} />
                </a>
                <p className="net-credit">{c.credit}</p>
                <details>
                  <summary>{c.label}</summary>
                  <p>{c.description}</p>
                  <a href={c.terms} rel="noreferrer" target="_blank">
                    {c.name} · Terms of use
                  </a>
                </details>
              </div>
            ))}
          </div>
          <small>
            {t(
              "按来源 AS 观测到的前缀生成 CIDR，可能覆盖同一网络内的其他服务。每次同步记录内容摘要和日期。",
              "CIDRs come from observed origin AS routes and can include other services. Each sync records a date and digest.",
            )}
          </small>
        </div>
      )}
      {!sources.items.length && (
        <div className="rt-card rt-empty">
          {t(
            "没有可见的来源。请先添加并验证公开仓库。",
            "No visible sources. Add and validate a public repository to begin.",
          )}
        </div>
      )}
      {sources.items.map((s) => (
        <div key={s.id} className="rt-card">
          <SourceStrip
            s={s}
            history={
              canOpen("routing")
                ? () => location.assign("/routing?tab=history&source=" + s.id)
                : undefined
            }
            reload={store.reload}
          />
          <div className="rt-pad rt-stack">
            <div className="rt-bar">
              <div className="rt-actions">
                <Badge>{names[s.origin.adapter]}</Badge>
                <code>{s.origin.path}</code>
                <Badge>
                  {s.group === "*" ? t("所有业务组", "All groups") : s.group}
                </Badge>
              </div>
              <div className="rt-actions">
                <strong>{n(s.summary.counts.files)}</strong>
                {t("集合", "sets")}
                <strong>{n(s.summary.counts.rules)}</strong>
                {t("规则", "rules")}
                <span>
                  {t("小火箭受限", "Limited for Shadowrocket")}{" "}
                  {n(s.summary.counts.limited)}
                </span>
              </div>
            </div>
            {s.summary.access === "review" && (
              <div className="rt-alert">
                {t(
                  "须核实本地使用权限。请配置限定版本的 ROUTING_LOCAL_INPUTS 或改绑已获权来源。生产下发需另行核验。",
                  "Check local rights and configure ROUTING_LOCAL_INPUTS for this exact revision or use an authorized source. Delivery requires separate verification.",
                )}
                <code>{s.summary.input}</code>
              </div>
            )}
            {s.summary.access === "mixed" && (
              <div className="rt-alert">
                {t(
                  "混合目录只同步经核实并写入 ROUTING_LOCAL_INPUTS 的具体文件。请将文件路径附在下列前缀之后，向第三方下发还需另行核权。",
                  "Mixed directory. Set ROUTING_LOCAL_INPUTS only for files authorized for local use, appending each path to this prefix. Check delivery rights separately.",
                )}
                <code>{s.summary.input}</code>
              </div>
            )}
            {s.summary.referenceOnly && (
              <small>
                {t(
                  "离线目录 · 未下载完整原文。独立组合前请同步所需的原始来源。",
                  "Offline index. Sync the original source before composing its full contents.",
                )}
              </small>
            )}
            <div className="rt-actions">
              <small>
                {t("引用方案", "Plans")} ·{" "}
                {
                  store.plans.filter((p) =>
                    p.spec.sources.some((x) => x.id === s.id),
                  ).length
                }
              </small>
              <small>
                {t("关联链接", "Links")} ·{" "}
                {
                  store.links.filter((l) =>
                    store.plans
                      .find((p) => p.id === l.plan)
                      ?.spec.sources.some((x) => x.id === s.id),
                  ).length
                }
              </small>
              <small>Mihomo · Shadowrocket</small>
            </div>
            <details>
              <summary>
                {t("来源与转换说明", "Provenance and conversions")}
              </summary>
              <p>
                {s.origin.adapter === "routeviews"
                  ? t(
                      "只取指定 AS 的 IPv4 和 IPv6 通告，按地址族规范化和合并。",
                      "Only IPv4 and IPv6 routes originated by this AS, normalized and coalesced.",
                    )
                  : s.origin.adapter === "v2fly"
                    ? t(
                        "解析服务定义、属性筛选与包含图。引用数 ",
                        "Service definitions, attribute filters and includes. References ",
                      ) + n(s.summary.counts.includes)
                    : s.origin.adapter === "meta"
                      ? t(
                          "核对所选文件的 Git 对象与长度。混合目录只读取已核准的域名与 IP 列表。",
                          "Git objects and sizes are checked. Mixed directories only fetch approved domain and IP lists.",
                        )
                      : t(
                          "只接受声明目录内的兼容规则集。",
                          "Only compatible rule sets in this directory are accepted.",
                        )}
              </p>
              {s.origin.repo.toLowerCase() === "metacubex/meta-rules-dat" && (
                <p>
                  {t(
                    "历史版本可能包含 V2Fly、Loyalsoldier、blackmatrix7 的间接贡献。归属以该次构建声明为准。",
                    "Historical versions can include indirect contributions from V2Fly, Loyalsoldier and blackmatrix7. Check the selected build for attribution.",
                  )}
                </p>
              )}
              <a
                rel="noreferrer"
                target="_blank"
                href={
                  s.origin.adapter === "routeviews"
                    ? "https://api.routeviews.org/guest/" + s.origin.path
                    : "https://github.com/" +
                      s.origin.repo +
                      (["meta", "v2fly", "publication", "classical"].includes(
                        s.origin.adapter,
                      )
                        ? "/tree/"
                        : "/blob/") +
                      (s.summary.commit || s.origin.reference) +
                      "/" +
                      s.origin.path
                }
              >
                {t("核对公开版本", "Inspect public revision")} →
              </a>
              <br />
              <code>{s.summary.commit}</code>
            </details>
            <div className="rt-bar">
              {canOpen("routing") && (
                <a href={"/routing?tab=catalog&source=" + s.id}>
                  {t("查看规则库", "Browse rules")} <ArrowRight size={14} />
                </a>
              )}
              {s.canEdit && (
                <div className="rt-actions">
                  <Button variant="outline" onClick={() => setEditor(s)}>
                    <Pencil />
                    {t("编辑", "Edit")}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={
                      busy ||
                      s.state === "syncing" ||
                      (!s.enabled && s.canEnable === false)
                    }
                    onClick={() =>
                      run(async () => {
                        if (
                          await apply(
                            s,
                            s.enabled
                              ? t("停用来源", "Disable source")
                              : t("重新启用", "Enable source"),
                            { enabled: !s.enabled },
                          )
                        )
                          store.reload();
                      })
                    }
                  >
                    <ButtonLabel
                      active={s.enabled}
                      idle={t("启用", "Enable")}
                      alternate={t("停用", "Disable")}
                    />
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        if (
                          await apply(
                            s,
                            t("删除来源", "Delete source"),
                            {},
                            "/delete",
                          )
                        )
                          store.reload();
                      })
                    }
                  >
                    <Trash />
                    {t("删除", "Delete")}
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      ))}
    </>
  );
}
