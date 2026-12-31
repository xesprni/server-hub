import { txt } from "../../locale";
import type { Snapshot } from "../../telemetry";
import { regionName, codeFor } from "../fleet/locations";
import { tone } from "../fleet/metrics";
import { onGlobe } from "./projection.ts";
import { coordinates, type Coordinates } from "./coordinates.ts";

export const severity = ["crit", "warn", "missing", "ok"] as const;
export type Level = (typeof severity)[number];
export type Group = {
  id: string;
  name: string;
  code: string;
  position: Coordinates | null;
  rows: Snapshot[];
  counts: Record<Level, number>;
  level: Level;
};
export function groupHosts(hosts: Snapshot[]) {
  const groups = new Map<string, Group>();
  for (const h of hosts) {
    const a = h.asset;
    const position = coordinates(a?.lon, a?.lat);
    const region = a?.region?.trim() || "";
    const label = regionName(region) || txt("未命名地区", "Unnamed region");
    const id = !position
      ? "unlocated"
      : !onGlobe(position)
        ? "outside"
        : JSON.stringify([region, position.lon, position.lat]);
    let group = groups.get(id);
    if (!group) {
      const name =
        id === "unlocated"
          ? txt("未定位", "Unlocated")
          : id === "outside"
            ? txt("范围外", "Outside map")
            : label;
      group = {
        id,
        name,
        position: position && onGlobe(position) ? position : null,
        code: codeFor(region),
        level: "ok",
        counts: { crit: 0, warn: 0, ok: 0, missing: 0 },
        rows: [],
      };
      groups.set(id, group);
    }
    const health = tone(h);
    const state =
      health === "offline" ? "crit" : health === "accent" ? "missing" : health;
    group.counts[state]++;
    if (severity.indexOf(state) < severity.indexOf(group.level))
      group.level = state;
    group.rows.push(h);
  }
  // A change in incident priority must not reorder the geographic controls.
  const ordered = [...groups.values()].sort(
    (a, b) =>
      Number(!a.position) - Number(!b.position) || a.id.localeCompare(b.id),
  );
  let index = 1;
  for (const g of ordered) {
    if (g.position && g.code === "—") g.code = "#" + index++;
  }
  return ordered;
}
export function formatLocation({ lat, lon }: Coordinates) {
  const axis = (v: number, a: string, b: string) =>
    Number(Math.abs(v).toFixed(4)) + "°" + (v > 0 ? a : v < 0 ? b : "");
  return axis(lat, "N", "S") + ", " + axis(lon, "E", "W");
}
export function breakdown(group: Group) {
  const names = {
    crit: txt("严重", "critical"),
    warn: txt("需关注", "attention"),
    missing: txt("缺测", "missing"),
    ok: txt("正常", "healthy"),
  };
  return severity
    .filter((key) => group.counts[key])
    .map((key) => group.counts[key] + " " + names[key])
    .join(" · ");
}
export function nameWithCode({ code, name }: Group) {
  return code === "—" || code.toUpperCase() === name.toUpperCase()
    ? name
    : name + " (" + code + ")";
}
export const countLabel = (n: number) =>
  n + txt(" 台", n === 1 ? " host" : " hosts");
