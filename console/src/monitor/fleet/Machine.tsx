import { regionName, tagName } from "./locations";
import { ArrowDown, ArrowUp } from "lucide-react";
import { phrase } from "../../locale";
import {
  type Snapshot,
  bytes,
  format,
  lineName,
  risk,
  slow,
  uptime,
  renewal,
} from "../../telemetry";
import { Pill } from "../../ui/status";
import { price, expiry, quota, regionCode, osName, tone } from "./metrics";
import { Arc } from "../charts/Arc";
export function Meter({
  value,
  color,
  tick = false,
}: {
  value: number | null | undefined;
  color: string;
  tick?: boolean;
}) {
  return (
    <div className="bar-track">
      <div
        className="bar-fill"
        style={{
          width: Math.min(100, Math.max(0, value ?? 0)) + "%",
          background: color,
        }}
      />
      {tick && <span className="bar-threshold-tick" />}
    </div>
  );
}
export function Usage({ h }: { h: Snapshot }) {
  const { label, high, percent } = quota(h);
  return (
    <>
      <div className="quota-row">
        <span>{phrase("本期流量")}</span>
        <span className={"quota-val " + (high ? "crit" : "")}>{label}</span>
      </div>
      <Meter
        value={percent}
        color={high ? "var(--status-crit)" : "var(--accent)"}
      />
    </>
  );
}
export function Rates({ h }: { h: Snapshot }) {
  return (
    <div className="net-io-row">
      <span className="io-metric rx">
        <ArrowDown />
        {bytes(h.online ? h.rx : null, true)}
      </span>
      <span className="io-metric tx">
        <ArrowUp />
        {bytes(h.online ? h.tx : null, true)}
      </span>
    </div>
  );
}
export function LineMini({ h }: { h: Snapshot }) {
  return (
    <div className="carrier-mini-grid">
      {h.lines?.length ? (
        h.lines.map((s) => {
          const missing = !h.online || !s.at,
            down = s.ok === false;
          return (
            <div
              key={s.source}
              className={
                "carrier-mini " +
                (missing
                  ? "is-missing"
                  : down
                    ? "is-outage"
                    : slow(s)
                      ? "is-slow"
                      : "")
              }
            >
              <span className="carrier-mini-name truncate" title={s.source}>
                {lineName(s.source, s.carrier)}
              </span>
              <span className="carrier-mini-lat">
                {missing
                  ? phrase("缺测")
                  : down
                    ? phrase("中断")
                    : format(s.ms, " ms")}
              </span>
              <span className="carrier-mini-loss">
                {!missing && s.loss != null
                  ? phrase("丢包") + " " + format(s.loss * 100, "%")
                  : "—"}
              </span>
            </div>
          );
        })
      ) : (
        <span className="header-note col-span-full">
          {phrase("未配置线路")}
        </span>
      )}
    </div>
  );
}
export function Gauges({ h, ring = false }: { h: Snapshot; ring?: boolean }) {
  return (
    <div className={ring ? "res-rings" : "res-bars"}>
      {(
        [
          ["cpu", "CPU", "cpu"],
          ["memory", phrase("内存"), "mem"],
          ["disk", phrase("磁盘"), "disk"],
        ] as const
      ).map(([key, name, id]) => {
        const value = h[key],
          tone =
            Number(value) >= 85 ? "crit" : Number(value) >= 75 ? "warn" : "",
          color = tone
            ? "var(--status-" + tone + ")"
            : "var(--metric-" + id + ")";
        return ring ? (
          <div className="ring-item gauge" key={key}>
            <Arc value={value} color={color} />
            <span className="ring-label">{name}</span>
          </div>
        ) : (
          <div key={key} className="res-bar-item gauge">
            <div className="res-bar-head">
              <span className="res-bar-name">{name}</span>
              <strong className={"res-bar-val " + tone}>
                {format(value, "%")}
              </strong>
            </div>
            <Meter value={value} color={color} tick />
          </div>
        );
      })}
    </div>
  );
}
export function Machine({ h, mode }: { h: Snapshot; mode: number }) {
  const a = h.asset;
  return (
    <a
      href={"/monitor/" + h.id}
      className={"host-card machine is-" + tone(h)}
      data-flip={h.id}
    >
      <div className="host-head">
        <div className="host-id-block">
          <div className="host-name-row">
            <span className="meta-chip region mono">{regionCode(h)}</span>
            <span className="host-name mono truncate" title={h.id}>
              {h.id}
            </span>
          </div>
          <div className="host-meta-row">
            <span className="meta-chip">{tagName(h.grp)}</span>
            <span className="meta-chip">{osName(h)}</span>
            <span className="host-uptime">
              {h.online
                ? uptime(h.uptime)
                : h.at
                  ? phrase("上次 ") +
                    new Date(h.at * 1000).toLocaleString([], {
                      month: "numeric",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: false,
                    })
                  : phrase("尚未采集")}
            </span>
          </div>
        </div>
        <Pill tone={tone(h)}>{risk(h)}</Pill>
      </div>
      {a && (
        <div className="host-billing-row">
          <div className="billing-tags">
            {regionName(a.region)}
            {a.tags[0] && (
              <span className="meta-chip">{tagName(a.tags[0])}</span>
            )}
            {a.tags.length > 1 && (
              <span
                className="meta-chip"
                title={a.tags.slice(1).map(tagName).join(", ")}
              >
                +{a.tags.length - 1}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="billing-cost">{price(a)}</span>
            <span
              className={
                "billing-expiry " +
                (renewal(a)
                  ? a.expires * 1000 <= Date.now()
                    ? "crit"
                    : "warn"
                  : "")
              }
            >
              {expiry(a)}
            </span>
          </div>
        </div>
      )}
      <Gauges h={h} ring={mode === 1} />
      <div className="net-quota-box">
        <Rates h={h} />
        <Usage h={h} />
      </div>
      <LineMini h={h} />
    </a>
  );
}
