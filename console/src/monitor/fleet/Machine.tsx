import { ArrowDown, ArrowUp, ChevronRight } from "lucide-react";
import { phrase } from "../../locale";
import { AssetText } from "../../world";
import {
  type Snapshot,
  bytes,
  format,
  lineName,
  risk,
  severity,
  slow,
  uptime,
} from "../../telemetry";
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
export function Machine({ h, mode }: { h: Snapshot; mode: number }) {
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
                  {phrase("丢包")} {format(s.loss * 100, "%")}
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
