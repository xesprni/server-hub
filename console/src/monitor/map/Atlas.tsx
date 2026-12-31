import { useMemo, useState } from "react";
import { txt, phrase } from "../../locale";
import { Pill } from "../../ui/status";
import { Base } from "./Base";
import {
  breakdown,
  formatLocation,
  nameWithCode,
  countLabel,
  type Group,
} from "./groups";
import { layout, leader, type Anchor } from "./layout";
import { Marker, Route } from "./Markers";
import { probeOrigin } from "./coordinates";
import { projectLonLat, onGlobe, views, type Focus } from "./projection.ts";
import { useViewport } from "./useViewport";

const configured = probeOrigin(import.meta.env.VITE_PROBE_ORIGIN);
const origin = configured && onGlobe(configured) ? configured : null;
const presets = {
  global: txt("全球", "Global"),
  asia: txt("东亚", "East Asia"),
  europe: txt("欧洲", "Europe"),
  namerica: txt("北美", "N. America"),
};
export function Atlas({
  groups,
  selected,
  toggle,
}: {
  groups: Group[];
  selected?: Group;
  toggle: (id: string) => void;
}) {
  const [focus, setFocus] = useState<Focus>("global");
  const { svg, compact } = useViewport(focus);
  const [hovered, hover] = useState(""),
    [focused, focusPoint] = useState("");
  const located = groups.filter((g) => g.position !== null);
  const byId = new Map(located.map((g) => [g.id, g]));
  // A group's key includes both coordinates. A metric frame can change
  // counts, color and rows, but never the placement of this list of keys.
  const keys = JSON.stringify(located.map((g) => g.id));
  const markers = useMemo(() => {
    const anchors: Anchor[] = located.map((g) => ({
      id: g.id,
      ...projectLonLat(g.position!.lon, g.position!.lat),
    }));
    if (origin)
      anchors.push({
        id: "origin",
        probe: true,
        ...projectLonLat(origin.lon, origin.lat),
      });
    return layout(anchors, focus, compact);
  }, [keys, focus, compact]);
  const candidate = byId.get(hovered) || byId.get(focused) || selected;
  const target = candidate && markers.find((m) => m.id === candidate.id);
  const active = target ? candidate : undefined;
  const above =
    target &&
    target.x < views[focus][0] + views[focus][2] * 0.65 &&
    target.y > views[focus][1] + views[focus][3] * 0.58;
  const routes = origin
    ? located.filter((g) => g.rows.some((h) => h.probes?.length))
    : [];
  const hidden = markers.filter((p) => !p.box && !p.probe).length;
  return (
    <div className="map-canvas-card">
      <div className="map-card-head">
        <div>
          <h2 className="section-title">
            {txt(
              "全球节点拓扑与地区状态",
              "Global node topology and regional health",
            )}
          </h2>
          <p>
            {!located.length
              ? txt(
                  "当前没有可定位的主机，可在主机列表中查看。",
                  "No hosts can be placed. All are available in the list.",
                )
              : routes.length
                ? txt(
                    "点选地区筛选主机。连线表示大圆路径，不代表实测路由。",
                    "Select a region to filter hosts. Arcs show great circles, not measured paths.",
                  )
                : txt(
                    "按配置的经纬度定位，点选地区筛选主机。",
                    "Select a mapped location to filter hosts.",
                  )}
          </p>
        </div>
        <div
          className="map-controls"
          role="group"
          aria-label={txt("地图视口", "Map focus")}
        >
          {(Object.keys(presets) as Focus[]).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={focus === k}
              onClick={() => {
                hover("");
                focusPoint("");
                setFocus(k);
              }}
            >
              {presets[k]}
            </button>
          ))}
        </div>
      </div>
      <div className="map-stage">
        <svg
          ref={svg}
          preserveAspectRatio="xMidYMid meet"
          viewBox={views.global.join(" ")}
          className="map-svg"
          role="group"
          aria-label={phrase("主机分布示意图")}
        >
          <Base />
          {origin && routes.length > 0 && (
            <g
              className="map-routes"
              data-active={!!active?.position}
              aria-hidden="true"
            >
              {routes.map((g) => (
                <Route
                  key={g.id}
                  target={g.position!}
                  origin={origin}
                  active={g === active}
                />
              ))}
            </g>
          )}
          <g aria-hidden="true" pointerEvents="none">
            {markers.map(
              (m) =>
                m.box && (
                  <path
                    key={m.id}
                    className={
                      "map-leader" +
                      (m.probe ? " probe-leader" : "") +
                      (m.id === active?.id ? " highlighted" : "")
                    }
                    d={leader(m, m.box)}
                  />
                ),
            )}
          </g>
          {markers.map((marker) => {
            const group = byId.get(marker.id);
            return (
              <Marker
                key={marker.id}
                marker={marker}
                group={group}
                selected={!!group && group === selected}
                highlighted={!!group && group === active}
                toggle={toggle}
                hover={hover}
                focus={focusPoint}
              />
            );
          })}
        </svg>
        <div
          className={
            "map-hover-chip" +
            (active?.position ? " visible" : "") +
            (above ? " above" : "")
          }
          role="status"
        >
          {active?.position && (
            <>
              <b className={"chip-title " + active.level}>
                {nameWithCode(active)}
              </b>
              <span>
                {countLabel(active.rows.length)} · {breakdown(active)}
              </span>
              <span className="mono">{formatLocation(active.position)}</span>
            </>
          )}
        </div>
      </div>
      <div className="chart-legend">
        <Pill tone="crit">{txt("严重异常或离线", "Critical / Offline")}</Pill>
        <Pill tone="warn">{phrase("需关注")}</Pill>
        <Pill tone="ok">{phrase("正常")}</Pill>
        <Pill tone="missing">{phrase("缺测")}</Pill>
        {origin && (
          <span className="status-pill probe">
            <span className="dot" />
            {txt("探测源", "Probe origin")}
          </span>
        )}
        <span className="map-source mono">
          Natural Earth 1:50m · {txt("本地矢量", "Local vector")}
        </span>
        {hidden > 0 && (
          <span>
            {txt("密集地区可从列表选择", "Use the list for dense regions")} (
            {hidden})
          </span>
        )}
      </div>
    </div>
  );
}
