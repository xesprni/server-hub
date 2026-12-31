import { phrase } from "./locale";
import { World } from "./world";
import { Machine } from "./monitor/fleet/Machine";
import { useFleet } from "./monitor/fleet/useFleet";
import {
  ArrowDown,
  ArrowUp,
  Search,
  ChartNoAxesColumn,
  ChartPie,
  Rows3,
  MapPin,
} from "lucide-react";
import { type Snapshot, risk, severity } from "./telemetry";
const modes = [
  [phrase("条形"), ChartNoAxesColumn],
  [phrase("环形"), ChartPie],
  [phrase("列表"), Rows3],
  [phrase("地图"), MapPin],
] as const;
export function Overview({
  rows,
  loading,
  error,
}: {
  rows: Snapshot[];
  loading: boolean;
  error: string;
}) {
  const {
    mode,
    setMode,
    group,
    setGroup,
    region,
    setRegion,
    tag,
    setTag,
    q,
    setQuery,
    sort,
    setSort,
    filter,
    select,
    results,
    affected,
    online,
    all,
    sum,
  } = useFleet(rows);
  if (error) return <p>{phrase("无法读取监控，请检查连接与权限后刷新。")}</p>;
  if (!rows.length)
    return (
      <p>
        {loading
          ? phrase("正在读取监控…")
          : phrase("暂无可查看的主机。请确认主机已接入并开启监控授权。")}
      </p>
    );
  return (
    <section className="overview">
      <div className="summary">
        <button
          aria-pressed={filter === "risk"}
          onClick={() => select(filter === "risk" ? "" : "risk")}
        >
          <small>{phrase("需关注")}</small>
          <b className={affected.length ? "hot" : ""}>
            {affected.length}
            {phrase("台")}
          </b>
        </button>
        <button
          aria-pressed={filter === "online"}
          onClick={() => select(filter === "online" ? "" : "online")}
        >
          <small>{phrase("在线 / 总数")}</small>
          <b>
            {online.length} / {all.length}
          </b>
        </button>
        <div>
          <small>{phrase("本期总流量")}</small>
          <b>{sum("bytes")}</b>
        </div>
        <div>
          <small>
            <ArrowDown />
            {phrase("实时下载")}
          </small>
          <b>{sum("rx")}</b>
        </div>
        <div>
          <small>
            <ArrowUp />
            {phrase("实时上传")}
          </small>
          <b>{sum("tx")}</b>
        </div>
        <div className="distribution">
          {[...all]
            .sort((a, b) => severity(b) - severity(a))
            .map((h) => (
              <a
                key={h.id}
                href={"/monitor/" + h.id}
                className={"level" + severity(h)}
                title={h.id + " · " + risk(h)}
                aria-label={h.id + " " + risk(h)}
              />
            ))}
        </div>
      </div>
      <div className="fleet-tools">
        <div className="lookup">
          <Search size={16} />
          <input
            type="search"
            value={q}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={phrase("搜索主机或分组")}
            aria-label={phrase("搜索主机")}
          />
        </div>
        <select
          aria-label={phrase("主机组")}
          value={group}
          onChange={(e) => setGroup(e.target.value)}
        >
          <option value="">{phrase("全部分组")}</option>
          {[...new Set(rows.map((h) => h.grp))].sort().map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <select
          aria-label={phrase("地区")}
          value={region}
          onChange={(e) => setRegion(e.target.value)}
        >
          <option value="">{phrase("全部地区")}</option>
          {[...new Set(rows.map((h) => h.asset?.region).filter(Boolean))].map(
            (n) => (
              <option key={n}>{n}</option>
            ),
          )}
        </select>
        <select
          aria-label={phrase("标签")}
          value={tag}
          onChange={(e) => setTag(e.target.value)}
        >
          <option value="">{phrase("全部标签")}</option>
          {[...new Set(rows.flatMap((h) => h.asset?.tags || []))].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        <select
          aria-label={phrase("排序")}
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="risk">{phrase("异常优先")}</option>
          <option value="renew">{phrase("最近到期")}</option>
          <option value="name">{phrase("按名称")}</option>
          <option value="cpu">{phrase("CPU 从高到低")}</option>
          <option value="traffic">{phrase("流量从高到低")}</option>
          <option value="latency">{phrase("延迟从高到低")}</option>
        </select>
        <div className="modes">
          {modes.map(([n, Icon], i) => (
            <button
              key={n}
              onClick={() => setMode(i)}
              aria-pressed={mode === i}
            >
              <Icon size={16} />
              {n}
            </button>
          ))}
        </div>
      </div>
      {filter && (
        <button className="clear-filter" onClick={() => select("")}>
          {phrase("仅看")}
          {filter === "risk" ? phrase("需关注") : phrase("在线")}
          {phrase("主机　×")}
        </button>
      )}
      {!results.length && <p>{phrase("没有匹配的主机，请调整筛选条件。")}</p>}
      {mode === 3 ? (
        <World hosts={results} />
      ) : (
        <div className={"machines mode" + mode} key={mode}>
          {results.map((h) => (
            <Machine h={h} mode={mode} key={h.id} />
          ))}
        </div>
      )}
    </section>
  );
}
