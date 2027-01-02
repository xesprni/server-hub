import { boundExtras } from "./Distribution";
import { useEffect, useState } from "react";
import { History as Clock } from "lucide-react";
import { Button } from "../ui/button";
import { txt as t } from "../locale";
import { routing } from "./transport";
import { useImpact } from "./Impact";
import { Badge, useWork } from "./Common";
import {
  when,
  n,
  errorText,
  type Store,
  type Source,
  type EventRow,
} from "./model";

export function History({ s, store }: { s: Source; store: Store }) {
  const [rows, load] = useState<EventRow[]>([]),
    [active, select] = useState<EventRow>(),
    [error, show] = useState(""),
    [before, older] = useState<number>();
  const [diff, update] = useState<Awaited<ReturnType<typeof routing.diff>>>(),
    [q, search] = useState(""),
    [limit, extend] = useState(60);
  const { dialog, apply } = useImpact(),
    { run, busy, notice } = useWork();
  useEffect(() => {
    const c = new AbortController();
    load([]);
    select(undefined);
    show("");
    routing
      .history(s, c.signal, before)
      .then((list) => {
        if (!c.signal.aborted) {
          load(list);
          select(list[0]);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) show(errorText(e));
      });
    return () => c.abort();
  }, [s.version, s.revision, s.id, before]);
  useEffect(() => {
    const c = new AbortController();
    update(undefined);
    extend(60);
    search("");
    if (active?.version)
      routing
        .diff(s, active, c.signal)
        .then((data) => {
          if (!c.signal.aborted) update(data);
        })
        .catch((e) => {
          if (!c.signal.aborted) show(errorText(e));
        });
    return () => c.abort();
  }, [active, s.id]);
  const labels: Record<string, string> = {
    added: t("新增", "Added"),
    modified: t("修改", "Modified"),
    removed: t("删除", "Removed"),
    renamed: t("更名", "Renamed"),
  };
  const status: Record<string, string> = {
    registered: t("已登记", "Registered"),
    ready: t("已同步", "Synced"),
    unchanged: t("无变化", "Unchanged"),
    rollback: t("已回滚", "Rolled back"),
    edit: t("已编辑", "Edited"),
    failed: t("失败", "Failed"),
    syncing: t("同步中", "Syncing"),
  };
  const changes = Object.entries(diff || {})
    .flatMap(([kind, items]) =>
      items.map((item: string | { from: string; to: string }) => ({
        kind,
        path: typeof item === "string" ? item : item.from + " → " + item.to,
      })),
    )
    .filter((x) => x.path.toLowerCase().includes(q.toLowerCase()));
  const used = store.plans.flatMap((p) => [
    ...p.spec.sources
      .filter((e) => e.id === s.id)
      .flatMap((x) =>
        x.items.map((i) =>
          p.spec.distribution?.dns.includes(i.path) ? i.path.slice(4) : i.path,
        ),
      ),
    ...Object.values(boundExtras(p.spec, store.sources.items)).flatMap((b) =>
      typeof b !== "string" && b.sourceId === s.id ? [b.path] : [],
    ),
  ]);
  return (
    <div className="rt-history">
      {dialog}
      <div className="rt-stack-sm">
        {rows.map((e) => (
          <button
            className={"rt-tile" + (active?.id === e.id ? " is-current" : "")}
            key={e.id}
            onClick={() => select(e)}
          >
            <div className="rt-bar">
              <code>{e.sha?.slice(0, 12) || "—"}</code>
              <Badge
                tone={
                  e.state === "failed"
                    ? "warn"
                    : e.version === s.version
                      ? "good"
                      : ""
                }
              >
                {status[e.state]}
              </Badge>
            </div>
            <small>
              {when(e.at)} ·{" "}
              {e.actor === "$bootstrap"
                ? t("初始化", "Initialization")
                : e.actor === "$scheduler"
                  ? t("自动同步", "Scheduled")
                  : e.actor}
            </small>
            <div className="rt-actions">
              {Object.keys(labels).map((k) => (
                <small key={k}>
                  {labels[k]} {e.details[k] || 0}
                </small>
              ))}
            </div>
          </button>
        ))}
        {rows.length === 50 && (
          <Button variant="outline" onClick={() => older(rows.at(-1)?.id)}>
            {t("更早的记录", "Older entries")}
          </Button>
        )}
        {before && (
          <Button variant="outline" onClick={() => older(undefined)}>
            {t("最新记录", "Latest entries")}
          </Button>
        )}
      </div>
      <div className="rt-card">
        <div className="rt-tools rt-bar">
          <h2>
            {t("文件变化", "File changes")} · {n(changes.length)}
          </h2>
          {active?.rollback && s.canEdit && (
            <Button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (
                    await apply(
                      s,
                      t("回滚至 ", "Roll back to ") + active.sha.slice(0, 12),
                      { version: active.version },
                      "/rollback",
                    )
                  )
                    store.reload();
                })
              }
            >
              <Clock />
              {t("回滚至此版本", "Roll back here")}
            </Button>
          )}
        </div>
        {notice}
        {error && <p role="alert">{error}</p>}
        <div className="rt-pad rt-stack">
          <input
            aria-label={t("筛选文件变化", "Filter changes")}
            value={q}
            onChange={(e) => search(e.target.value)}
            placeholder={t("按路径搜索", "Filter by path")}
          />
          {active?.state === "failed" ? (
            <p className="rt-alert">
              {t(
                "未替换当时的可用版本。",
                "The verified snapshot was retained.",
              )}
            </p>
          ) : !diff ? (
            <p>{t("正在核对版本…", "Checking versions…")}</p>
          ) : !changes.length ? (
            <p>{t("无匹配变化", "No matching changes")}</p>
          ) : (
            changes.slice(0, limit).map((x) => (
              <div className="rt-actions rt-diff" key={x.kind + x.path}>
                <Badge tone={x.kind === "removed" ? "warn" : "good"}>
                  {labels[x.kind]}
                </Badge>
                <code>{x.path}</code>
                {used.some((p) => x.path.split(" → ").includes(p)) && (
                  <Badge tone="warn">{t("方案已引用", "In use")}</Badge>
                )}
              </div>
            ))
          )}
          {changes.length > limit && (
            <Button variant="outline" onClick={() => extend(limit + 60)}>
              {t("查看更多", "Show more")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
