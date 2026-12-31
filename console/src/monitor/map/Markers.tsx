import { useMemo } from "react";
import { txt } from "../../locale";
import { type Position } from "./layout";
import type { Coordinates } from "./coordinates";
import { routePath } from "./routes";
import {
  breakdown,
  countLabel,
  formatLocation,
  nameWithCode,
  type Group,
} from "./groups";

export function Route({
  origin,
  target,
  active,
}: {
  origin: Coordinates;
  target: Coordinates;
  active: boolean;
}) {
  const d = useMemo(
    () => routePath(origin, target),
    [origin.lon, origin.lat, target.lon, target.lat],
  );
  return d ? (
    <path
      className={"map-arc" + (active ? " is-active" : "")}
      d={d}
      pointerEvents="none"
    />
  ) : null;
}
function Callout({
  marker,
  group,
  title,
  selected,
}: {
  marker: Position;
  group?: Group;
  title: string;
  selected: boolean;
}) {
  const b = marker.box!;
  const badgeX = b.x - b.w / 2 + b.h / 2;
  const n = group?.rows.length ?? 0;
  const digitScale = n >= 100 ? 0.31 : n >= 10 ? 0.42 : 0.46;
  const badgeScale = group ? (n >= 100 ? 0.43 : 0.39) : 0.14;
  return (
    <g className="map-callout">
      {group && (
        <rect
          className="map-hit"
          x={b.x - b.w / 2}
          y={b.y - b.h / 2 - (marker.pad ?? 0)}
          width={b.w}
          height={b.h + 2 * (marker.pad ?? 0)}
          fill="transparent"
          role="button"
          tabIndex={0}
          aria-label={title}
          aria-pressed={selected}
        />
      )}
      <rect
        className="map-pill"
        x={b.x - b.w / 2}
        y={b.y - b.h / 2}
        width={b.w}
        height={b.h}
        rx={b.h / 2}
      />
      <circle cx={badgeX} cy={b.y} r={b.h * badgeScale} fill="currentColor" />
      {group && (
        <text
          className="badge-number"
          x={badgeX}
          y={b.y}
          fontSize={b.h * digitScale}
        >
          {n}
        </text>
      )}
      <text
        className="map-code"
        x={b.x + b.h * (group ? 0.39 : 0.26)}
        y={b.y}
        fontSize={b.h * (group?.code && group.code.length > 3 ? 0.35 : 0.46)}
      >
        {group ? group.code : txt("探测源", "Probe")}
      </text>
    </g>
  );
}

export function Marker({
  marker,
  group,
  selected,
  highlighted,
  toggle,
  hover,
  focus,
}: {
  marker: Position;
  group?: Group;
  selected: boolean;
  highlighted: boolean;
  toggle: (key: string) => void;
  hover: (key: string) => void;
  focus: (key: string) => void;
}) {
  const { id, x, y, radius, box } = marker;
  const title = group?.position
    ? [
        nameWithCode(group),
        countLabel(group.rows.length),
        breakdown(group),
        formatLocation(group.position),
      ].join(" · ")
    : txt("探测源", "Probe origin");
  const interactive = !!group && !!box;
  return (
    <g
      className={
        "map-marker " +
        (group?.level ?? "probe") +
        (highlighted ? " is-highlighted" : "")
      }
      role={interactive ? undefined : "img"}
      aria-label={interactive ? undefined : title}
      onPointerEnter={
        interactive
          ? (e) => {
              if (e.pointerType !== "touch") hover(id);
            }
          : undefined
      }
      onPointerLeave={interactive ? () => hover("") : undefined}
      onFocus={
        interactive
          ? () => {
              hover("");
              focus(id);
            }
          : undefined
      }
      onBlur={interactive ? () => focus("") : undefined}
      onClick={interactive ? () => toggle(id) : undefined}
      onKeyDown={
        interactive
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (!e.repeat) toggle(id);
              }
            }
          : undefined
      }
    >
      {box && (
        <Callout
          marker={marker}
          group={group}
          title={title}
          selected={selected}
        />
      )}
      <circle className="map-halo" cx={x} cy={y} r={radius * 2.1} />
      <circle className="map-anchor" cx={x} cy={y} r={radius} />
    </g>
  );
}
