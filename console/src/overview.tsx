import { useAccess } from "./shell/Access";
import { forms } from "./forms-model";
import { GroupFilter } from "./governance/Groups";
import { Settings } from "./monitor/fleet/Settings";
import "./monitor/fleet/scan.css";
import { groupName, regionName, tagName } from "./monitor/fleet/locations";
import { NativeSelect } from "./ui/controls";
import { useEffect, useRef } from "react";
import {
  Search,
  ChartNoAxesColumn,
  ChartPie,
  Rows3,
  MapPin,
} from "lucide-react";
import { MapView } from "./monitor/map/MapView";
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

const orderedModes = (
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
const modes = [2, 0, 1, 3].map((i) => orderedModes[i]);
export function Overview({
  rows,
  refresh,
  edit,
  admin,
}: {
  rows: Snapshot[];
  refresh: () => void;
  edit: (f: Form) => void;
  admin: boolean;
}) {
  const { canOpen, can } = useAccess();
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
    <NativeSelect
      className="select filter-select"
      aria-label={name}
      value={value}
      onChange={(e) => change(e.target.value)}
    >
      <option value="">{label}</option>
      {[...new Set(options.filter(Boolean))].map((v) => (
        <option key={v} value={v}>
          {name === phrase("地区")
            ? regionName(v!)
            : name === phrase("标签")
              ? tagName(v!)
              : groupName(v!)}
        </option>
      ))}
    </NativeSelect>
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
          {admin && rows.length > 0 && (
            <Settings host={rows[0].id} edit={edit} />
          )}
          {canOpen("releases") && can("deploy") && (
            <button
              className="btn btn-primary"
              onClick={() => edit(forms.releases)}
            >
              {txt("新建发布", "New release")}
            </button>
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
                <GroupFilter
                  kind="host"
                  value={group}
                  onChange={setGroup}
                  fallback={rows.map((h) => h.grp)}
                />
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
                <NativeSelect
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
                </NativeSelect>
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
              <MapView hosts={results} />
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
