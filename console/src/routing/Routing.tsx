import { useEffect, useState } from "react";
import {
  History as Clock,
  SlidersHorizontal,
  Layers,
  Link,
  GitBranch,
  ArrowLeft,
} from "lucide-react";
import { txt as t } from "../locale";
import { Button } from "../ui/button";
import { routing } from "./transport";
import { useAccess } from "../shell/Access";
import { Studio } from "./studio/Studio";
import { SourcesPage, SourceStrip } from "./Sources";
import { Plans } from "./Plans";
import { Links, Reveal, Issue } from "./Links";
import { Catalog } from "./Catalog";
import { History } from "./History";
import { PickSource, Badge } from "./Common";
import { type Store, type Tab, errorText, n } from "./model";
import "./routing.css";
import "./workspace.css";
import { HistoryNavigation } from "./HistoryNavigation";
import {
  useHistoryNavigation,
  page,
  routingReturn,
} from "./useHistoryNavigation";

export function Routing(props: Parameters<typeof Workspace>[0]) {
  return (
    <HistoryNavigation>
      <Workspace {...props} />
    </HistoryNavigation>
  );
}
type Snapshot = Omit<Store, "reload" | "canOpenSubscriptions"> & {
  requested?: number;
  preselected?: number;
};

// A URL is only a hint. Check it against the same scoped options as the
// delivery form before displaying a subscription identifier or return link.
async function preselect(
  plans: Store["plans"],
  id: number,
  signal: AbortSignal,
) {
  const groups = new Set(plans.map((p) => p.group));
  for (const group of groups) {
    if (signal.aborted) break;
    const items = await routing.eligible(group, signal);
    if (items.some((item) => item.id === id)) return id;
  }
}

function Workspace({
  sourcesOnly,
  refreshAt,
  canOpenSubscriptions,
}: {
  sourcesOnly: boolean;
  refreshAt: number;
  canOpenSubscriptions: boolean;
}) {
  const { query, navigate, entry } = useHistoryNavigation();
  const { canOpen } = useAccess();
  const raw = query.get("subscription") || "";
  const sub =
    canOpenSubscriptions && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(+raw)
      ? +raw
      : undefined;
  const tab = page(query);
  const source = Number(query.get("source")) || 0;
  const pick = (id: number) => navigate({ source: String(id) });
  const go = (tab: Tab, sourceId?: number) =>
    navigate({ tab, ...(sourceId ? { source: String(sourceId) } : {}) });
  const [data, set] = useState<Snapshot>(),
    [error, fail] = useState(""),
    [version, update] = useState(0);
  const [canIssue, setCanIssue] = useState<number>(0);
  const [issue, create] = useState<number>(),
    [secret, reveal] = useState("");
  const reload = () => update((x) => x + 1);
  useEffect(() => {
    create(undefined);
    reveal("");
  }, [entry]);
  useEffect(() => {
    const caption = {
      plans: t("规则方案与覆盖", "Plans & overrides"),
      catalog: t("上游规则库", "Rule library"),
      history: t("版本历史", "Version history"),
      links: t("下发链接", "Delivery links"),
    };
    const current =
      data?.sources.items.find((s) => s.id === source) ||
      data?.sources.items[0];
    if (sourcesOnly || tab !== "plans" || !current)
      document.title = [
        sourcesOnly
          ? t("上游管理", "Rule sources")
          : t("分流规则", "Proxy routing"),
        !sourcesOnly && caption[tab],
        !sourcesOnly &&
          (tab === "history" || tab === "catalog") &&
          current?.name,
        "Server Hub",
      ]
        .filter(Boolean)
        .join(" · ");
  }, [entry, sourcesOnly, tab, source, data]);
  useEffect(() => {
    const c = new AbortController();
    let next = 0;
    const load = async () => {
      try {
        const [sources, plans, links] = await Promise.all([
          routing.sources(c.signal),
          routing.plans(c.signal),
          routing.links(c.signal),
        ]);
        const preselected =
          sub && sources.merged
            ? await preselect(plans, sub, c.signal)
            : undefined;
        if (c.signal.aborted) return;
        fail("");
        set({
          sources,
          plans,
          links,
          epoch: Date.now(),
          requested: sub,
          preselected,
        });
        const busy =
          sources.pending?.state === "syncing" ||
          sources.items.some((s) => s.state === "syncing");
        // Schedule against the server clock so a skewed client clock cannot
        // leave an expired rate window on screen until the next full poll.
        const observed = sources.serverTime ?? Date.now() / 1000;
        const until = sources.items
          .flatMap((s) => [s.retryAt, s.syncRetryAt])
          .filter((t): t is number => !!t)
          .map((t) => Math.max(250, (t - observed) * 1000 + 100));
        next = window.setTimeout(load, Math.min(busy ? 1900 : 45000, ...until));
      } catch (e) {
        if (!c.signal.aborted) {
          fail(errorText(e));
          const code = (e as { status?: number }).status;
          if (code === 401 || code === 403) set(undefined);
          else next = window.setTimeout(load, 5000);
        }
      }
    };
    void load();
    return () => {
      c.abort();
      clearTimeout(next);
    };
  }, [version, refreshAt, sub]);
  if (!data || data.requested !== sub)
    return (
      <div className="rt">
        <p className={error ? "rt-alert" : "rt-card rt-empty rt-loading"}>
          {error || t("正在读取规则与授权…", "Loading rules and permissions…")}
        </p>
      </div>
    );
  const store = {
    ...data,
    canOpenSubscriptions,
    reload,
  };
  if (query.has("subscription") && (!sub || sub !== data.preselected)) {
    return (
      <section className="panel" role="alert">
        <h1>{t("无法预选该订阅", "Subscription unavailable")}</h1>
        <a href={sourcesOnly ? "/routing/sources" : "/routing"}>
          {sourcesOnly
            ? t("返回上游", "Back to sources")
            : t("返回分流规则", "Back to routing")}
        </a>
      </section>
    );
  }
  const { items, write } = data.sources;
  // Explicit legacy links still open material review, import and issuance.
  if (
    !sourcesOnly &&
    data.sources.admin &&
    canOpen("nodes") &&
    canOpenSubscriptions &&
    !sub &&
    !query.has("view") &&
    !["plans", "catalog", "links", "history"].includes(
      query.get("tab") || "",
    ) &&
    data.plans.length
  ) {
    const plan =
      data.plans.find((p) => p.id === Number(query.get("plan"))) ||
      data.plans[0];
    return <Studio key={plan.id} store={store} current={plan} />;
  }
  const current = items.find((s) => s.id === source) || items[0];
  const count = items.reduce((sum, s) => sum + s.summary.counts.files, 0);
  const tabs = [
    [
      "plans",
      SlidersHorizontal,
      t("规则方案与覆盖", "Plans & overrides"),
      data.plans.length,
    ],
    ["catalog", Layers, t("上游规则库", "Rule library"), count],
    ["links", Link, t("下发链接", "Delivery links"), data.links.length],
    [
      "history",
      Clock,
      data.sources.manage
        ? t("版本差异与回滚", "History & rollback")
        : t("版本历史", "Version history"),
      0,
    ],
  ] as const;
  const management =
    "/routing/sources" + routingReturn(entry.search).slice("/routing".length);
  const back = sub ? "/subscriptions/" + sub : "/subscriptions";
  return (
    <div className="rt rt-stack">
      {error && (
        <p className="rt-alert" role="alert">
          {error}
        </p>
      )}
      <datalist id="rt-groups">
        {data.sources.groups.map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>
      {!sourcesOnly && <Availability sources={store.sources} />}
      {sourcesOnly ? (
        <SourcesPage store={store} />
      ) : (
        <>
          <div className="rt-bar rt-title">
            <div>
              <h1>{t("分流规则", "Proxy routing")}</h1>
              <p>
                {t(
                  "按业务组组合不同来源的规则，管理优先级、冲突和下发。",
                  "Combine sources by group, review conflicts and manage delivery.",
                )}
              </p>
            </div>
            <div className="rt-actions">
              <Button variant="outline" asChild>
                <a href={management}>
                  <GitBranch />
                  {t("上游管理", "Rule sources")}
                </a>
              </Button>
              {write && (
                <Button
                  disabled={
                    tab === "plans"
                      ? !canIssue
                      : !data.plans.some(
                          (p) => p.enabled && p.health?.state !== "blocked",
                        )
                  }
                  onClick={() => create(tab === "plans" ? canIssue : 0)}
                >
                  <Link />
                  {t("生成下发链接", "Create link")}
                </Button>
              )}
            </div>
          </div>
          {sub && canOpenSubscriptions && (
            <div className="rt-bar rt-alert">
              <a href={back}>
                <ArrowLeft size={14} />{" "}
                {t("返回原订阅", "Back to subscription")} #{sub}
              </a>
              <b>
                {t(
                  "仅预选订阅，确认后才会签发。",
                  "Subscription preselected. Confirm to issue.",
                )}
              </b>
            </div>
          )}
          {!write && (
            <div className="rt-actions">
              <Badge>{t("只读", "Read only")}</Badge>
              <small>
                {t(
                  "可以查看来源、方案与校验结果。",
                  "You can inspect sources, plans and validation results.",
                )}
              </small>
            </div>
          )}
          {current ? (
            <>
              <div className="rt-card rt-pad rt-bar">
                <div className="rt-stack-sm">
                  <b>
                    <GitBranch size={15} />{" "}
                    {t("已接入的独立规则源", "Connected rule sources")}
                  </b>
                  <div className="rt-actions">
                    {items.map((source) => (
                      <button
                        key={source.id}
                        onClick={() => {
                          go("catalog", source.id);
                        }}
                      >
                        <Badge
                          tone={source.error || !source.enabled ? "warn" : ""}
                        >
                          {source.name} @{source.summary.commit?.slice(0, 8)}{" "}
                          {!source.enabled
                            ? t("已停用", "Disabled")
                            : source.error
                              ? t("保留旧版", "Using previous version")
                              : ""}
                        </Badge>
                      </button>
                    ))}
                  </div>
                </div>
                <a href={management}>{t("管理上游来源", "Manage sources")} →</a>
              </div>
            </>
          ) : (
            <div className="rt-card rt-empty">
              <h2>{t("尚无可用规则", "No rule sets yet")}</h2>
              <p>
                {t(
                  "先添加并校验一个上游。纯节点订阅不受影响。",
                  "Add and verify a source. Existing node subscriptions are unaffected.",
                )}
              </p>
              <a href={management}>{t("管理上游", "Manage sources")}</a>
            </div>
          )}
          <div className="rt-bar rt-tabs">
            <nav aria-label={t("分流工作区", "Routing workspace")}>
              {tabs.map(([k, Icon, label, value]) => (
                <button key={k} aria-pressed={tab === k} onClick={() => go(k)}>
                  <Icon size={16} />
                  {label}
                  {k !== "history" && <span>{n(value)}</span>}
                </button>
              ))}
            </nav>
            {canOpenSubscriptions && (
              <a href={back}>
                {sub
                  ? t("返回订阅", "Back to subscription")
                  : t("仅节点订阅", "Node subscriptions")}{" "}
                →
              </a>
            )}
          </div>
          {current && (
            <>
              {" "}
              {tab === "catalog" || tab === "history" ? (
                <div className="rt-bar">
                  <PickSource items={items} id={current.id} choose={pick} />
                  <small>
                    {t("按来源单独核验版本", "Verified per source")}
                  </small>
                </div>
              ) : null}
              {tab === "history" && (
                <SourceStrip
                  s={current}
                  reload={reload}
                  history={() => go("history")}
                />
              )}
            </>
          )}
          {tab === "plans" && current && (
            <Plans store={store} issue={create} gate={setCanIssue} />
          )}
          {tab === "catalog" && current && (
            <Catalog key={current.id} s={current} />
          )}
          {tab === "history" && current && (
            <History key={current.id} s={current} store={store} />
          )}
          {tab === "links" && (
            <Links store={store} reveal={reveal} issue={() => create(0)} />
          )}
          {issue !== undefined && (
            <Issue
              initial={issue}
              sub={sub}
              close={() => create(undefined)}
              store={store}
              reveal={reveal}
            />
          )}
          {secret && <Reveal url={secret} close={() => reveal("")} />}
        </>
      )}
    </div>
  );
}

function Availability({ sources }: { sources: Store["sources"] }) {
  const enabled = sources.items.filter((s) => s.enabled);
  const previous = enabled.filter((s) => s.error && s.version);
  const message = !sources.items.length
    ? sources.pending?.state === "syncing"
      ? t(
          "首次校验中，尚无可用版本。",
          "First verification in progress. No active version yet.",
        )
      : sources.pending?.state === "failed"
        ? t(
            "来源校验失败，尚无健康快照。",
            "Verification failed. No healthy snapshot is available.",
          )
        : sources.pending?.state === "ready"
          ? t(
              "有已验证草稿，保存后才会启用。",
              "A draft is verified. Save it to activate the source.",
            )
          : t(
              "尚无来源，待首次同步。",
              "No sources have been connected for this group.",
            )
    : !enabled.length
      ? t(
          "全部来源已停用，相关下发已阻止。",
          "All sources are disabled. Dependent downloads are blocked.",
        )
      : !enabled.some((s) => s.version)
        ? t("尚无健康快照。", "No verified snapshot is available.")
        : previous.length
          ? t(
              "部分来源更新失败，沿用上次成功版本。",
              "Some updates failed. Serving the previous verified revisions.",
            )
          : "";
  return message ? (
    <div role="status" className="rt-alert">
      {message}
    </div>
  ) : null;
}
