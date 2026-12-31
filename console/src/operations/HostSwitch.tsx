import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { phrase, txt } from "../locale";
import { useQuery } from "../hooks/useQuery";
import { QueryState } from "../ui/QueryState";
export function switchUrl(page: string, id: string, tab = "") {
  const url = new URL(location.href);
  url.pathname = "/" + page + "/" + encodeURIComponent(id);
  if (tab) url.searchParams.set("tab", tab);
  else url.searchParams.delete("tab");
  return url.pathname + url.search + url.hash;
}
export function HostSwitch({
  id,
  page,
  others,
  tab,
}: {
  id: string;
  page: string;
  others?: string[];
  tab: string;
}) {
  const [open, toggle] = useState(false),
    [query, find] = useState("");
  const search = query.trim().toLowerCase();
  // Only seven IDs accompany a single-host snapshot. Use the monitor
  // projection on explicit search, never the broader operations inventory.
  const [earlier, keep] = useState<string[]>([]);
  const after = earlier.at(-1);
  const inventory = page === "hosts";
  const directory = useQuery<{ id: string }[]>(
    !open
      ? undefined
      : inventory
        ? "/hosts" + (after ? "?after=" + encodeURIComponent(after) : "")
        : search
          ? "/monitor-overview"
          : undefined,
  );
  const options = directory.data
    ? [...earlier, ...directory.data.map((row) => row.id)]
    : (others ?? earlier);
  const matches = [id, ...options.filter((n) => n !== id)]
    .filter((n) => n.toLowerCase().includes(search))
    .slice(0, 8);
  return (
    <details
      className="quick-switch"
      onToggle={(e) => {
        toggle(e.currentTarget.open);
        if (!e.currentTarget.open) {
          find("");
          keep([]);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.currentTarget.open = false;
          e.currentTarget.querySelector("summary")?.focus();
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget))
          e.currentTarget.open = false;
      }}
    >
      <summary className="chip-toggle" title={id}>
        <h1 className="page-title">{id}</h1>
        <ChevronDown size={16} />
      </summary>
      <div className="host-switch">
        <input
          type="search"
          aria-label={phrase("搜索主机")}
          value={query}
          onChange={(e) => find(e.target.value)}
          placeholder={phrase("搜索主机")}
        />
        <QueryState state={directory} />
        {matches.map((n) => (
          <a
            key={n}
            aria-current={id === n ? "page" : undefined}
            href={switchUrl(page, n, tab)}
          >
            {n}
          </a>
        ))}
        {inventory && directory.data?.length === 500 && (
          <button className="btn btn-ghost" onClick={() => keep(options)}>
            {txt("搜索更多主机", "Search more hosts")}
          </button>
        )}
        <a href={"/" + page}>{txt("查看全部", "View all")}</a>
      </div>
    </details>
  );
}
