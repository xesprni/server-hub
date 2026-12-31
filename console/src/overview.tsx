import { phrase } from "./locale";
import { AssetText, World } from "./world";
import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Search,
  ChartNoAxesColumn,
  ChartPie,
  Rows3,
  MapPin,
  ChevronRight,
} from "lucide-react";
import {
  type Snapshot,
  bytes,
  format,
  lineName,
  risk,
  severity,
  slow,
  uptime,
  finite,
} from "./telemetry";
const modes = [
  [phrase("条形"), ChartNoAxesColumn],
  [phrase("环形"), ChartPie],
  [phrase("列表"), Rows3],
  [phrase("地图"), MapPin],
] as const;
const meters = [
  ["cpu", "CPU"],
  ["memory", phrase("内存")],
  ["disk", phrase("磁盘")],
] as const;
function Gauge({
  value,
  label,
  ring,
}: {
  value?: number;
  label: string;
  ring: boolean;
}) {
  const width = Math.min(100, Math.max(value ?? 0, 0));
  return (
    <div className={"gauge " + (width >= 85 ? "hot" : "")}>
      <span>{label}</span>
      {ring ? (
        <svg viewBox="0 0 40 40" aria-hidden>
          <circle cx="20" cy="20" r="17" />
          <circle
            cx="20"
            cy="20"
            r="17"
            pathLength="100"
            strokeDasharray={width + " 100"}
          />
        </svg>
      ) : (
        <div>
          <div style={{ width: width + "%" }} />
        </div>
      )}
      <strong>{format(value, "%")}</strong>
    </div>
  );
}
export function Usage({ h }: { h: Snapshot }) {
  const t = h.traffic;
  return (
    <div className="usage">
      <span>{phrase("本期流量")}</span>
      <strong
        className={t?.limit && Number(t.bytes) >= t.limit * 0.85 ? "hot" : ""}
      >
        {bytes(t?.bytes)}
        {t?.limit ? " / " + bytes(t.limit) : ""}
      </strong>
    </div>
  );
}
function Machine({ h, mode }: { h: Snapshot; mode: number }) {
  return (
    <a className={"machine level" + severity(h)} href={"/monitor/" + h.id}>
      <div className="identity">
        <div>
          <b>{h.id}</b>
          <small>
            {h.grp}
            {" · "}
            {h.os}
            {" · "}
            {h.online
              ? uptime(h.uptime)
              : h.at
                ? phrase("上次 ") + new Date(h.at * 1000).toLocaleString()
                : phrase("尚未采集")}
          </small>
        </div>
        <span className="health">{risk(h)}</span>
        <ChevronRight size={16} />
      </div>
      <AssetText asset={h.asset} />
      <div className="gauges">
        {meters.map(([k, n]) => (
          <Gauge key={k} label={n} value={h[k]} ring={mode === 1} />
        ))}
      </div>
      <div className="rates">
        <span>
          <ArrowDown />
          {bytes(h.online ? h.rx : null, true)}
        </span>
        <span>
          <ArrowUp />
          {bytes(h.online ? h.tx : null, true)}
        </span>
      </div>
      <Usage h={h} />
      <div className="routes">
        {h.lines?.length ? (
          h.lines.map((s) => (
            <div key={s.source} title={s.source}>
              <small>{lineName(s.source, s.carrier)}</small>
              <b className={h.online && slow(s) ? "hot" : ""}>
                {!h.online || !s.at
                  ? phrase("缺测")
                  : !s.ok
                    ? phrase("中断")
                    : format(s.ms, " ms")}
              </b>
              {h.online && s.loss != null && s.loss > 0 && (
                <small className="hot">
                  {phrase("丢包")}
                  {format(s.loss * 100, "%")}
                </small>
              )}
            </div>
          ))
        ) : (
          <small>{phrase("未配置线路")}</small>
        )}
      </div>
    </a>
  );
}
export function Overview({
  rows,
  loading,
  error,
}: {
  rows: Snapshot[];
  loading: boolean;
  error: string;
}) {
  const [mode, setMode] = useState(0),
    [group, setGroup] = useState(""),
    [region, setRegion] = useState(""),
    [tag, setTag] = useState(""),
    [q, setQuery] = useState(""),
    [sort, setSort] = useState("risk"),
    [filter, select] = useState("");
  if (error) return <p>{phrase("无法读取监控，请检查连接与权限后刷新。")}</p>;
  if (!rows.length)
    return (
      <p>
        {loading
          ? phrase("正在读取监控…")
          : phrase("暂无可查看的主机。请确认主机已接入并开启监控授权。")}
      </p>
    );
  const all = rows.filter(
    (h) =>
      (!group || group === h.grp) &&
      (!region || h.asset?.region === region) &&
      (!tag || h.asset?.tags.includes(tag)) &&
      [h.id, h.grp, h.os, h.asset?.region, ...(h.asset?.tags || [])]
        .join(" ")
        .toLowerCase()
        .includes(q.toLowerCase().trim()),
  );
  const affected = all.filter((h) => severity(h)),
    online = all.filter((h) => h.online);
  const sum = (key: "rx" | "tx" | "bytes") => {
    const nums = (key === "bytes" ? all : online)
      .map((h) => (key === "bytes" ? h.traffic?.bytes : h[key]))
      .filter(finite);
    return bytes(
      nums.length ? nums.reduce((a, b) => a + b, 0) : null,
      key !== "bytes",
    );
  };
  const rank = (h: Snapshot) =>
    sort === "risk"
      ? severity(h)
      : sort === "renew"
        ? -(h.asset?.expires || Infinity)
        : sort === "cpu"
          ? (h.cpu ?? -1)
          : sort === "traffic"
            ? (h.traffic?.bytes ?? -1)
            : sort === "latency"
              ? Math.max(-1, ...(h.lines || []).map((l) => l.ms ?? -1))
              : 0;
  const results = [
    ...(filter === "risk" ? affected : filter === "online" ? online : all),
  ].sort((a, b) => rank(b) - rank(a) || a.id.localeCompare(b.id));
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
        <div className={"machines mode" + mode}>
          {results.map((h) => (
            <Machine h={h} mode={mode} key={h.id} />
          ))}
        </div>
      )}
    </section>
  );
}
