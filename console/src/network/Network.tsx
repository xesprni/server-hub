import { useNetwork } from "./data";
import { Nodes } from "./Nodes";
import { Subscriptions } from "./Subscriptions";
import { Workbench } from "./Workbench";
import { type Form } from "../forms-model";
import type { Row } from "../models";
import { txt } from "../locale";
import "./network.css";
export function Network({
  page,
  refreshAt,
  detail,
  edit,
  show,
}: {
  page: string;
  refreshAt: number;
  detail?: string;
  edit?: (f: Form) => void;
  show?: (r: Row) => void;
}) {
  const { store, error, reload } = useNetwork(refreshAt);
  if (!store) return <p role="status">{error || "读取节点与订阅…"}</p>;
  const group =
    page === "nodes" &&
    new URLSearchParams(location.search).get("tab") === "groups";
  const tabs = [
    ["/nodes", txt("节点清单", "Nodes"), store.directory.node_count],
    [
      "/nodes?tab=groups",
      txt("节点分组", "Groups"),
      store.directory.items.length,
    ],
    ["/subscriptions", txt("节点订阅", "Subscriptions"), store.subs.length],
  ] as const;
  return (
    <div className="nx">
      <nav className="nx-tabs" aria-label="节点与订阅">
        {tabs.map(([url, label, count], i) => (
          <a
            href={url}
            key={url}
            aria-current={
              i === (page === "subscriptions" ? 2 : group ? 1 : 0)
                ? "page"
                : undefined
            }
          >
            {label}
            <span>{count}</span>
          </a>
        ))}
      </nav>
      {error && <p role="alert">{error}</p>}
      {page === "nodes" ? (
        <Nodes {...{ store, group, reload, edit: edit!, show: show! }} />
      ) : detail ? (
        <Workbench {...{ store, reload, id: Number(detail), refreshAt }} />
      ) : (
        <Subscriptions {...{ store, reload }} />
      )}
    </div>
  );
}
