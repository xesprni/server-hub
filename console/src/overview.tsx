import { useEffect, useRef } from "react";
import {
  Activity,
  Search,
  ChartNoAxesColumn,
  ChartPie,
  Rows3,
  MapPin,
} from "lucide-react";
import { World } from "./world";
import { Machine } from "./monitor/fleet/Machine";
import { List } from "./monitor/fleet/List";
import { Summary } from "./monitor/fleet/Summary";
import { Segments } from "./motion/Segments";
import { useFlip } from "./motion/useFlip";
import { StatePanel } from "./ui/status";
import { useFleet } from "./monitor/fleet/useFleet";
import type { Snapshot } from "./telemetry";
import type { Form } from "./forms-model";
import { phrase, txt } from "./locale";
import { priority } from "./monitor/fleet/metrics";
const modes = (
  [
    ["条形", ChartNoAxesColumn],
    ["环形", ChartPie],
    ["列表", Rows3],
    ["地图", MapPin],
  ] as const
).map(([n, Icon], i) => ({
  key: String(i),
  node: (
    <>
      <Icon />
      {phrase(n)}
    </>
  ),
}));
export function Overview({
  rows,
  refresh,
  edit,
  admin,
}: {
  rows: Snapshot[];
  loading: boolean;
  error: string;
  refresh: () => void;
  edit: (f: Form) => void;
  admin: boolean;
}) {
  const state = useFleet(rows),
    {
      group,
      setGroup,
      region,
      setRegion,
      tag,
      setTag,
      q,
      setQuery,
      filter,
      select,
      mode,
      setMode,
      sort,
      setSort,
      results,
    } = state;
  const { ref, capture } = useFlip(
    JSON.stringify([group, region, tag, q, filter, sort]),
  );
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        !document.querySelector("[role=dialog]") &&
        !/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)
      ) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const target =
    [...rows].sort((a, b) => priority(b) - priority(a)).find((h) => h.online) ??
    rows[0];
  const reset = () => {
    setGroup("");
    setTag("");
    setRegion("");
    setQuery("");
    select("all");
  };
  const option = (
    name: string,
    label: string,
    value: string,
    change: (v: string) => void,
    options: (string | undefined)[],
  ) => (
    <select
      className="select filter-select"
      aria-label={name}
      value={value}
      onChange={(e) => change(e.target.value)}
    >
      <option value="">{label}</option>
      {[...new Set(options.filter(Boolean))].map((v) => (
        <option key={v}>{v}</option>
      ))}
    </select>
  );
  return (
    <section
      className="overview"
      onChangeCapture={capture}
      onClickCapture={capture}
    >
      <div className="page-head">
        <div>
          <h1 className="page-title">{phrase("监控总览")}</h1>
          <p className="page-head-sub">
            {rows.length}{" "}
            {txt(
              "台主机的实时健康、跨网线路质量、月流量与续费风险。",
              "hosts · Health, network paths, usage and renewals.",
            )}
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {admin && (
            <button
              className="btn btn-secondary"
              onClick={() =>
                edit({
                  title: phrase("调整汇总与保留周期"),
                  path: "/monitor-settings",
                  method: "PUT",
                  values: { window: 300, retention: 30 },
                })
              }
            >
              {phrase("汇总与保留周期")}
            </button>
          )}
          {target && (
            <a className="btn btn-primary" href={"/monitor/" + target.id}>
              <Activity />
              <span className="truncate">
                {target.id} {txt("监控详情", "Telemetry")}
              </span>
            </a>
          )}
        </div>
      </div>
      {!rows.length ? (
        <StatePanel kind="empty" retry={refresh} />
      ) : (
        <>
          <Summary state={state} />
          <div className="filter-bar">
            <div className="filter-controls">
              <div className="input-wrap filter-search">
                <span className="input-icon">
                  <Search />
                </span>
                <input
                  ref={search}
                  className="input"
                  type="search"
                  aria-label={phrase("搜索主机")}
                  placeholder={txt(
                    "搜索主机名、分组、地区或标签…",
                    "Find a host, group, region or tag…",
                  )}
                  value={q}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <span className="kbd-hint">/</span>
              </div>
              <div className="filter-selects-row">
                {option(
                  phrase("主机组"),
                  phrase("全部分组"),
                  group,
                  setGroup,
                  rows.map((h) => h.grp),
                )}
                {option(
                  phrase("地区"),
                  phrase("全部地区"),
                  region,
                  setRegion,
                  rows.map((h) => h.asset?.region),
                )}
                {option(
                  phrase("标签"),
                  phrase("全部标签"),
                  tag,
                  setTag,
                  rows.flatMap((h) => h.asset?.tags || []),
                )}
                <select
                  className="select filter-select"
                  value={sort}
                  aria-label={phrase("排序")}
                  onChange={(e) => setSort(e.target.value)}
                >
                  {Object.entries({
                    risk: phrase("异常优先"),
                    renew: phrase("最近到期"),
                    name: phrase("按名称"),
                    cpu: phrase("CPU 从高到低"),
                    traffic: phrase("流量从高到低"),
                    latency: phrase("延迟从高到低"),
                  }).map(([id, n]) => (
                    <option key={id} value={id}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <Segments
              items={modes}
              label={txt("视图", "View")}
              value={String(mode)}
              choose={(v) => setMode(+v)}
            />
          </div>
          <div ref={ref}>
            {!results.length ? (
              <StatePanel kind="filtered" retry={reset} />
            ) : mode === 3 ? (
              <World hosts={results} />
            ) : mode === 2 ? (
              <List rows={results} />
            ) : (
              <div className="hosts-grid">
                {results.map((h) => (
                  <Machine key={h.id} h={h} mode={mode} />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
