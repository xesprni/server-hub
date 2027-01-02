import { type ReactNode, useState } from "react";
import { X, Search } from "lucide-react";
import { Dialog } from "../ui/controls";
import { Button } from "../ui/button";
import {
  type Tag,
  type Directory,
  type Coverage,
  type Subscription,
  message,
  pct,
  amount,
} from "./data";
import "./network.css";
export function Sheet({
  title,
  close,
  children,
  footer,
  modal = false,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  footer?: ReactNode;
  modal?: boolean;
  wide?: boolean;
}) {
  return (
    <Dialog title={title} close={close} drawer={!modal}>
      <section className={"nx nx-sheet" + (wide ? " nx-wide" : "")}>
        <header className="nx-row">
          <h2>{title}</h2>
          <Button
            className="btn-icon"
            variant="ghost"
            aria-label="关闭"
            data-dismiss
          >
            <X />
          </Button>
        </header>
        <div className="nx-body">{children}</div>
        {footer && <footer className="nx-row">{footer}</footer>}
      </section>
    </Dialog>
  );
}
export function SearchBox({
  value,
  set,
  hint,
}: {
  value: string;
  set: (s: string) => void;
  hint: string;
}) {
  return (
    <label className="nx-search">
      <Search />
      <input
        type="search"
        aria-label={hint}
        placeholder={hint}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}
export function Tags({ groups }: { groups: Tag[] }) {
  return (
    <div className="nx-flow">
      {groups.map((g) => (
        <span className="nx-tag" key={g.id}>
          <Dot color={g.color} />
          {g.name}
        </span>
      ))}
      {!groups.length && <small>未分组</small>}
    </div>
  );
}
export function Dot({ color }: { color: string }) {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <circle cx="5" cy="5" r="4" fill={color} />
    </svg>
  );
}
export function Health({
  row,
}: {
  row: { online_count: number; total_count: number };
}) {
  return (
    <span
      className={
        "nx-tag " +
        (row.online_count === row.total_count && row.total_count
          ? "is-ok"
          : "is-warn")
      }
    >
      {row.online_count} / {row.total_count} 在线
    </span>
  );
}
export function Regions({ counts }: { counts: Record<string, number> }) {
  return (
    <div className="nx-flow">
      {Object.entries(counts).map(([key, num]) => (
        <span key={key} className="nx-tag">
          {key} ×{num}
        </span>
      ))}
    </div>
  );
}
export function Progress({ s }: { s: Subscription }) {
  const p = pct(s);
  return (
    <div className={"nx-usage " + (p >= 100 ? "over" : p >= 80 ? "warm" : "")}>
      <div className="nx-row">
        <span>
          {amount(s.used_bytes)} /{" "}
          {s.quota_bytes ? amount(s.quota_bytes) : "不限"}
        </span>
        <b>{s.quota_bytes ? p + "%" : ""}</b>
      </div>
      <progress value={p} max={100} />
    </div>
  );
}
export function CoverageGrid({ data }: { data: Coverage }) {
  return (
    <div className="nx-grid">
      {data.coverage.map((c) => (
        <div
          key={c.id}
          className={
            "nx-row nx-bin " + (c.status === "covered" ? "is-ok" : "is-warn")
          }
        >
          <strong>{c.name}</strong>
          <span>
            ×{c.count}{" "}
            {c.status === "fallback"
              ? "将使用兜底"
              : c.status === "empty"
                ? "无可用出口"
                : ""}
          </span>
        </div>
      ))}
    </div>
  );
}
export function useAction() {
  const [busy, set] = useState(false),
    [error, fail] = useState("");
  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    set(true);
    fail("");
    try {
      await action();
    } catch (e) {
      fail(message(e));
    } finally {
      set(false);
    }
  }
  return {
    busy,
    run,
    error: error && (
      <p className="nx-note is-bad" role="alert">
        {error}
      </p>
    ),
  };
}
export function Summary({ directory: d }: { directory: Directory }) {
  return (
    <div className="nx-strip nx-flow">
      <span>
        节点分组 <b>{d.items.length}</b>
      </span>
      <span>
        节点总健康度{" "}
        <b>
          {d.online_count} / {d.node_count} 在线
        </b>
      </span>
      <a href="/nodes?unassigned=true">
        未分组节点 <b>{d.unassigned_node_count}</b>
      </a>
    </div>
  );
}
