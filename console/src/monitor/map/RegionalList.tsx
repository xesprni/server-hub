import { txt, phrase } from "../../locale";
import { bytes, format, risk, type Snapshot } from "../../telemetry";
import { Pill } from "../../ui/status";
import { tone, regionCode, price } from "../fleet/metrics";
import { regionName, groupName } from "../fleet/locations";
import { formatLocation, type Group } from "./groups";

export function RegionalList({
  groups,
  hosts,
  selected,
  toggle,
}: {
  groups: Group[];
  hosts: Snapshot[];
  selected?: Group;
  toggle: (id: string) => void;
}) {
  const rows = selected?.rows ?? hosts;
  const counts = new Map<string, number>();
  for (const g of groups) counts.set(g.name, (counts.get(g.name) ?? 0) + 1);
  return (
    <section className="map-canvas-card places">
      <div className="places-head">
        <h2 className="section-title">
          {txt("区域与主机", "Regions and hosts")} ({rows.length})
        </h2>
        {selected && (
          <button className="btn btn-ghost btn-sm" onClick={() => toggle("")}>
            {phrase("全部地区")}
          </button>
        )}
      </div>
      <div className="cities chip-group">
        <button
          className="chip-toggle"
          aria-pressed={!selected}
          onClick={() => toggle("")}
        >
          {phrase("全部地区")} {hosts.length}
        </button>
        {groups.map((g) => {
          const coords = g.position ? formatLocation(g.position) : "";
          return (
            <button
              className="chip-toggle"
              key={g.id}
              title={coords || undefined}
              aria-pressed={selected === g}
              onClick={() => toggle(g.id)}
            >
              {g.position && g.code.startsWith("#") ? g.code + " · " : ""}
              {g.name}
              {(counts.get(g.name) ?? 0) > 1 && coords
                ? " · " + coords
                : ""}{" "}
              {g.rows.length}
            </button>
          );
        })}
      </div>
      <div className="city-hosts" key={selected?.id}>
        {rows.map((h) => (
          <a
            href={"/monitor/" + encodeURIComponent(h.id)}
            key={h.id}
            className={"map-row " + tone(h)}
          >
            <div className="map-row-head">
              <span className="meta-chip mono">{regionCode(h)}</span>
              <b className="mono truncate">{h.id}</b>
              <span className="header-note truncate">
                {h.asset?.region
                  ? regionName(h.asset.region)
                  : phrase("未定位")}
              </span>
              <Pill tone={tone(h)}>{risk(h)}</Pill>
            </div>
            <div className="map-row-summary mono">
              <span>
                CPU {format(h.cpu, "%")} · {txt("内存", "RAM")}{" "}
                {format(h.memory, "%")}
              </span>
              <span>
                {bytes(h.traffic?.bytes)}
                {h.traffic?.limit ? " / " + bytes(h.traffic.limit) : ""}
                {h.asset ? " · " + price(h.asset) : ""}
              </span>
            </div>
            <span className="sr-only">{groupName(h.grp)}</span>
          </a>
        ))}
      </div>
    </section>
  );
}
