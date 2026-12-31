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
  ["条形", ChartNoAxesColumn],
  ["环形", ChartPie],
  ["列表", Rows3],
  ["地图", MapPin],
] as const;
const meters = [
  ["cpu", "CPU"],
  ["memory", "内存"],
  ["disk", "磁盘"],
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
      <span>本期流量</span>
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
                ? "上次 " + new Date(h.at * 1000).toLocaleString()
                : "尚未采集"}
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
                  ? "缺测"
                  : !s.ok
                    ? "中断"
                    : format(s.ms, " ms")}
              </b>
              {h.online && s.loss != null && s.loss > 0 && (
                <small className="hot">丢包 {format(s.loss * 100, "%")}</small>
              )}
            </div>
          ))
        ) : (
          <small>未配置线路</small>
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
  if (error) return <p>无法读取监控，请检查连接与权限后刷新。</p>;
  if (!rows.length)
    return (
      <p>
        {loading
          ? "正在读取监控…"
          : "暂无可查看的主机。请确认主机已接入并开启监控授权。"}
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
          <small>需关注</small>
          <b className={affected.length ? "hot" : ""}>{affected.length} 台</b>
        </button>
        <button
          aria-pressed={filter === "online"}
          onClick={() => select(filter === "online" ? "" : "online")}
        >
          <small>在线 / 总数</small>
          <b>
            {online.length} / {all.length}
          </b>
        </button>
        <div>
          <small>本期总流量</small>
          <b>{sum("bytes")}</b>
        </div>
        <div>
          <small>
            <ArrowDown />
            实时下载
          </small>
          <b>{sum("rx")}</b>
        </div>
        <div>
          <small>
            <ArrowUp />
            实时上传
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
            placeholder="搜索主机或分组"
            aria-label="搜索主机"
          />
        </div>
        <select
          aria-label="主机组"
          value={group}
          onChange={(e) => setGroup(e.target.value)}
        >
          <option value="">全部分组</option>
          {[...new Set(rows.map((h) => h.grp))].sort().map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <select
          aria-label="地区"
          value={region}
          onChange={(e) => setRegion(e.target.value)}
        >
          <option value="">全部地区</option>
          {[...new Set(rows.map((h) => h.asset?.region).filter(Boolean))].map(
            (n) => (
              <option key={n}>{n}</option>
            ),
          )}
        </select>
        <select
          aria-label="标签"
          value={tag}
          onChange={(e) => setTag(e.target.value)}
        >
          <option value="">全部标签</option>
          {[...new Set(rows.flatMap((h) => h.asset?.tags || []))].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        <select
          aria-label="排序"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="risk">异常优先</option>
          <option value="renew">最近到期</option>
          <option value="name">按名称</option>
          <option value="cpu">CPU 从高到低</option>
          <option value="traffic">流量从高到低</option>
          <option value="latency">延迟从高到低</option>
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
          仅看{filter === "risk" ? "需关注" : "在线"}主机　×
        </button>
      )}
      {!results.length && <p>没有匹配的主机，请调整筛选条件。</p>}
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
