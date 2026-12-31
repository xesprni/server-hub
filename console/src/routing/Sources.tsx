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
  meta: "MetaCubeX · geo",
  classical: "Classical · LIST / YAML",
};
const presets: Origin[] = [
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
  const [origin, setOrigin] = useState<Origin>(current?.origin || presets[0]),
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
              setOrigin(presets.find((p) => p.adapter === e.target.value)!)
            }
          >
            {presets.map((p) => (
              <option key={p.adapter} value={p.adapter}>
                {names[p.adapter]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("公开 GitHub 仓库", "Public GitHub repository")}
          <input
            value={origin.repo}
            placeholder="owner/repo"
            onChange={(e) => setOrigin({ ...origin, repo: e.target.value })}
          />
        </label>
        <label>
          {t("分支、标签或提交", "Branch, tag or commit")}
          <input
            value={origin.reference}
            onChange={(e) =>
              setOrigin({ ...origin, reference: e.target.value })
            }
          />
        </label>
        <label>
          {t("规则目录", "Rule directory")}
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
          "仅支持公开仓库，无需提供凭据。验证会读取完整版本并核对文件与引用，可能需要数分钟。",
          "Public repositories only. Validation reads the full revision and checks references. It may take several minutes.",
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
              {s.origin.reference === s.summary.commit
                ? t("固定版本", "Pinned")
                : s.origin.reference.slice(0, 32)}
            </Badge>
            <code title={s.summary.commit}>
              @{s.summary.commit?.slice(0, 8)}
            </code>
            <SourceBadge s={s} />
          </div>
          <small>
            {t("最近成功", "Last success")} {when(s.syncedAt)}
            {" · "}
            {t("上次检查", "Last check")} {when(s.checkedAt)}
            {" · "}
            {s.summary.license}
          </small>
        </div>
        <div className="rt-actions">
          {s.canEdit ? (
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
              disabled={busy || !s.enabled || s.state === "syncing"}
              onClick={() =>
                run(async () => {
                  await routing.sync(s.id);
                  reload();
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
      {s.error && (
        <p className="rt-alert">
          {issueText(s.error)}{" "}
          {s.version &&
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
            t("已验证的规则集", "Verified rule sets"),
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
                <code>{s.origin.path}/</code>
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
                {s.origin.adapter === "v2fly"
                  ? t(
                      "解析服务定义、属性筛选与包含图。引用数 ",
                      "Service definitions, attribute filters and includes. References ",
                    ) + n(s.summary.counts.includes)
                  : s.origin.adapter === "meta"
                    ? t(
                        "校验完整地理规则目录，选用域名与 IP 的原生列表。同源二进制和 YAML 不重复计数。",
                        "The full geographic tree is verified. Domain and IP lists are counted once across encodings.",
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
                  "https://github.com/" +
                  s.origin.repo +
                  "/tree/" +
                  s.summary.commit +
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
                    disabled={busy}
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
