import { coordinates } from "../map/coordinates";
import { txt } from "../../locale";
import { groupName, regionName, tagName } from "./locations";
import { flags, priority } from "./metrics";
import { useState } from "react";
import { type Snapshot, bytes, finite, severity } from "../../telemetry";
export function useFleet(rows: Snapshot[]) {
  const [mode, changeMode] = useState(() =>
      new URLSearchParams(location.search).get("mode") === "map" ? 3 : 0,
    ),
    [group, setGroup] = useState(""),
    [region, setRegion] = useState(""),
    [tag, setTag] = useState(""),
    [q, setQuery] = useState(""),
    [sort, setSort] = useState("risk"),
    [filter, select] = useState("all");
  const setMode = (v: number) => {
    const url = new URL(location.href);
    if (v === 3) url.searchParams.set("mode", "map");
    else {
      url.searchParams.delete("mode");
      if (url.hash === "#map") url.hash = "";
    }
    history.replaceState(history.state, "", url);
    changeMode(v);
  };
  const all = rows.filter(
    (h) =>
      (!group || group === h.grp) &&
      (!region || h.asset?.region === region) &&
      (!tag || h.asset?.tags.includes(tag)) &&
      [
        h.id,
        h.grp,
        groupName(h.grp),
        h.os,
        h.asset?.region,
        !coordinates(h.asset?.lon, h.asset?.lat)
          ? txt("未定位", "Unlocated")
          : "",
        regionName(h.asset?.region ?? ""),
        ...(h.asset?.tags || []),
        ...(h.asset?.tags || []).map(tagName),
      ]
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
      ? priority(h)
      : sort === "renew"
        ? -(h.asset?.expires || Infinity)
        : sort === "cpu"
          ? (h.cpu ?? -1)
          : sort === "traffic"
            ? (h.traffic?.bytes ?? -1)
            : sort === "latency"
              ? Math.max(-1, ...(h.lines || []).map((l) => l.ms ?? -1))
              : 0;
  const results = all
    .filter(flags[filter as keyof typeof flags])
    .sort((a, b) => rank(b) - rank(a) || a.id.localeCompare(b.id));
  return {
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
  };
}
