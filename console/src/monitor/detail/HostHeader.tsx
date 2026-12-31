import { groupName, regionName, tagName } from "../fleet/locations";
import { localTime } from "../../presentation/terms";
import { Server } from "lucide-react";
import { txt, phrase } from "../../locale";
import { type Snapshot, uptime, risk } from "../../telemetry";
import { regionCode, price, expiry, osName, tone } from "../fleet/metrics";
import { Pill } from "../../ui/status";
export function HostHeader({ host: h }: { host: Snapshot }) {
  const a = h.asset;
  return (
    <>
      <section className="quick-switch">
        <span className="quick-switch-label">
          <Server />
          {txt("快速切换主机", "Quick switch")}
        </span>
        <div className="chip-group">
          {[h.id, ...(h.switches ?? [])].slice(0, 8).map((n) => (
            <a
              key={n}
              className={"chip-toggle " + (h.id === n ? "is-active" : "")}
              href={"/monitor/" + n}
            >
              {n}
            </a>
          ))}
        </div>
      </section>
      <section className="detail-identity">
        <div className="detail-title-row">
          <span className="meta-chip mono region">{regionCode(h)}</span>
          <h1 className="page-title mono break-all">{h.id}</h1>
          <Pill tone={tone(h)}>{risk(h)}</Pill>
        </div>
        <div className="detail-meta-strip">
          {[
            a?.region && regionName(a.region),
            groupName(h.grp),
            ...(a?.tags || []).map(tagName),
            osName(h),
          ]
            .filter(Boolean)
            .map((v, i) => (
              <span className="meta-chip" key={i}>
                {v}
              </span>
            ))}
          <span className="mono">
            {h.online
              ? uptime(h.uptime)
              : h.at
                ? phrase("上次 ") + localTime(h.at)
                : phrase("等待采集")}
          </span>
          {a && (
            <span className="mono">
              {price(a)} · {expiry(a)}
            </span>
          )}
        </div>
      </section>
    </>
  );
}
