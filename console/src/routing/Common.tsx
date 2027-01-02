import { Issues } from "./groups/Issues";
import { Status } from "./Status";
import { useState, type ReactNode } from "react";
import { ChevronUp, ChevronDown, X } from "lucide-react";
import { txt as t } from "../locale";
import { Dialog } from "../ui/controls";
import { Button } from "../ui/button";
import {
  errorText,
  labels,
  n,
  issueText,
  type Preview,
  type Source,
} from "./model";
export function Panel({
  title,
  close,
  children,
  drawer = true,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  drawer?: boolean;
}) {
  return (
    <Dialog {...{ title, close, drawer }}>
      <section className="dialog rt rt-dialog">
        <div className="rt-bar">
          <h2>{title}</h2>
          <Button
            variant="ghost"
            className="btn-icon"
            data-dismiss
            aria-label={t("关闭", "Close")}
          >
            <X />
          </Button>
        </div>
        {children}
      </section>
    </Dialog>
  );
}
export function useWork() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return {
    run,
    busy,
    error,
    notice: error && (
      <p className="rt-alert" role="alert">
        {error}
      </p>
    ),
  };
}
export function Badge({
  children,
  tone = "",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={"rt-pill " + tone}>{children}</span>;
}
export function SourceBadge({ s }: { s: Source }) {
  const state = !s.enabled
    ? t("已停用", "Disabled")
    : s.state === "failed"
      ? t("同步失败", "Sync failed")
      : s.state === "syncing"
        ? t("同步中", "Syncing")
        : s.summary.referenceOnly
          ? t("已登记", "Registered")
          : s.version
            ? t("服务中", "Serving")
            : t("待同步", "Not synced");
  return (
    <Badge
      tone={
        s.state === "failed"
          ? "warn"
          : s.enabled && s.state === "ready"
            ? "good"
            : ""
      }
    >
      {state}
    </Badge>
  );
}
export function PickSource({
  items,
  id,
  choose,
}: {
  items: Source[];
  id: number;
  choose: (id: number) => void;
}) {
  return (
    <select
      aria-label={t("上游来源", "Source")}
      value={id}
      onChange={(e) => choose(+e.target.value)}
    >
      {items.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name} · {s.summary.commit?.slice(0, 8)}
        </option>
      ))}
    </select>
  );
}
export function Order({
  move,
  index,
  count,
}: {
  move: (d: number) => void;
  index: number;
  count: number;
}) {
  return (
    <span
      className="rt-sort"
      onKeyDown={(e) => {
        if (e.altKey && ["ArrowUp", "ArrowDown"].includes(e.key)) {
          e.preventDefault();
          move(e.key === "ArrowUp" ? -1 : 1);
        }
      }}
    >
      <button
        type="button"
        disabled={!index}
        aria-label={t("上移", "Move up")}
        onClick={() => move(-1)}
      >
        <ChevronUp />
      </button>
      <button
        type="button"
        disabled={index === count - 1}
        aria-label={t("下移", "Move down")}
        onClick={() => move(1)}
      >
        <ChevronDown />
      </button>
    </span>
  );
}
export const shift = <T,>(rows: T[], i: number, d: number) => {
  const next = [...rows];
  if (i + d >= 0 && i + d < rows.length)
    [next[i], next[i + d]] = [rows[i + d], rows[i]];
  return next;
};
export function Review({
  value,
  compact,
  jump,
}: {
  jump?: (id: string) => void;
  value: Preview;
  compact?: boolean;
}) {
  const counts: [string, number][] = [
    [t("原始", "Input"), value.original],
    [t("合并重复", "Duplicates"), value.duplicates],
    [t("生效", "Effective"), value.effective],
  ];
  if (value.health?.groupCount === undefined)
    counts.push(
      [t("未处理限制", "Unresolved restrictions"), value.unsupported],
      [t("已排除", "Excluded"), value.health?.excluded || 0],
      [t("未决", "Unresolved"), value.unresolved],
    );
  const destination = (id: string) =>
    value.groupResolution?.groups.find((g) => g.id === id)?.name ??
    labels[id] ??
    id;
  return (
    <div className="rt-stack">
      <div className="rt-actions">
        {!compact && <Status health={value.health} detail />}
        {value.parts && <CountLine values={counts} />}
      </div>
      {value.groupPreview && (
        <details className="rt-box">
          <summary>
            {t(
              "策略组片段 · 仅合并配置",
              "Policy group fragment · merged only",
            )}
          </summary>
          <pre className="rt-order-code">{value.groupPreview}</pre>
        </details>
      )}
      <Issues layout={value.groupResolution} jump={jump} />
      {value.policy && (
        <details className="rt-box">
          <summary>
            {t(
              "合并配置的实际顺序与依赖",
              "Merged rule order and dependencies",
            )}{" "}
            · {value.policy.rules.length}
          </summary>
          <small>
            {t(
              "内联条件和分支按下列顺序首匹配。set 编号对应下方文件。独立规则仅包含去重条件，不含传输分支与出口。",
              "Inline rules and branches use first match. Set IDs refer to the files below. Standalone exports include deduplicated predicates without transport branches or targets.",
            )}
          </small>
          <pre className="rt-order-code">
            {value.policy.rules
              .map((line, i) => [i + 1, line].join(" · "))
              .join("\n")}
          </pre>
          {value.policy.sets.map((s) => (
            <div key={s.name} className="rt-bar">
              <code>
                {s.name} · {s.path}
              </code>
              <b>{n(s.count)}</b>
            </div>
          ))}
        </details>
      )}
      {value.adaptations?.replacements?.map((row) => (
        <div className="rt-alert" key={row.id}>
          <code>
            {row.path} · {row.condition} → {row.replacement}
          </code>
        </div>
      ))}
      {!!value.adaptations?.excluded?.length && (
        <details className="rt-alert" open>
          <summary>
            {t(
              "已明确排除，命中流量继续匹配",
              "Excluded predicates fall through",
            )}{" "}
            · {value.adaptations.excluded.length}
          </summary>
          {value.adaptations.excluded.map((r) => (
            <p key={r.id}>
              <code>
                {r.path} · {r.condition}
              </code>
            </p>
          ))}
        </details>
      )}
      {!!value.variants?.length && (
        <details>
          <summary>{t("原生与组合条件差异", "Variant changes")}</summary>
          {value.variants.map((row, i) => (
            <div className="rt-bar" key={i}>
              <code>{row.path}</code>
              <b>
                {n(row.before)} → {n(row.after)}
              </b>
            </div>
          ))}
        </details>
      )}
      {value.parts && !value.policy && (
        <small>
          {t(
            "以优先顺序保留首次匹配，同名策略组和依赖按来源隔离。",
            "First matches follow priority order. Groups and dependencies are isolated by source.",
          )}
        </small>
      )}
      {value.adaptations && (
        <small>
          <CountLine
            values={[
              [t("精确展开", "Exact expansions"), value.adaptations.expanded],
              [t("同后缀覆盖", "Covered by suffix"), value.adaptations.covered],
              [t("兜底覆盖", "Final coverage"), value.adaptations.terminal],
              [
                t("已确认替代", "Reviewed replacements"),
                value.adaptations.reviewed,
              ],
            ]}
          />
        </small>
      )}
      {value.parts?.map((p) => (
        <div key={p.index} className="rt-review-row">
          <span>
            {p.index + 1}.{" "}
            {p.source === -3
              ? t("遥测例外", "Telemetry exception")
              : p.name ||
                (p.source === -2
                  ? t("自定义", "Custom")
                  : t("方案增补", "Plan addition"))}{" "}
            {p.commit?.slice(0, 8)}
          </span>
          <code>
            {p.source === -3
              ? p.path.replace("DOMAIN,", "") + " → " + destination(p.target)
              : p.source > 0
                ? p.path
                : destination(p.target)}
          </code>
          <b>
            {n(p.original)} → {n(p.effective)}
          </b>
        </div>
      ))}
      {value.terminal && (
        <p>
          {t("最终兜底", "Final policy")} · {destination(value.terminal)}
        </p>
      )}
      {value.errors?.slice(0, 5).map((e, i) => (
        <p className="rt-alert" key={i}>
          {issueText(e.reason)} {e.condition}
        </p>
      ))}
      {!!value.unresolved && (
        <p className="rt-alert">
          {t("待决定的目标冲突", "Conflicting destinations")} ·{" "}
          {n(value.unresolved)}
        </p>
      )}
      {!!value.trace?.length && (
        <details>
          <summary>
            {value.policy
              ? t("独立规则去重与归属", "Standalone deduplication and origins")
              : t("匹配顺序与归属", "Order and attribution")}
          </summary>
          {value.trace.map((r, i) => (
            <p key={i} className="rt-trace">
              <code>{r.condition}</code> → {destination(r.target)} ·{" "}
              {t("命中第", "Winner ")}
              {r.winner + 1}
              {t(" 项，共同来源 ", " · Origins ")}
              {r.origins.map((k) => k + 1).join(", ")}
            </p>
          ))}
        </details>
      )}
      {value.preview && <pre>{value.preview}</pre>}
    </div>
  );
}

function CountLine({ values }: { values: [string, number][] }) {
  return (
    <span className="rt-countline">
      {values.map(([label, count]) => (
        <span key={label}>
          {label} <b>{n(count)}</b>
        </span>
      ))}
    </span>
  );
}
