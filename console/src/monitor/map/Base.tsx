import { memo, useId } from "react";
import paths from "./physical.json";
import { views, grid, equator } from "./projection";

// The paths and grid remain mounted while the interactive layer changes.
// Reuse the same shoreline for shelf and land rather than duplicating its data.
export const Base = memo(function Base() {
  const key = useId();
  const land = key + "land",
    sea = key + "sea";
  return (
    <g className="atlas-base" aria-hidden="true" pointerEvents="none">
      <defs>
        <linearGradient id={sea} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="var(--map-sea-top)" />
          <stop offset="1" stopColor="var(--map-sea-bottom)" />
        </linearGradient>
        <path
          id={land}
          fillRule="evenodd"
          vectorEffect="non-scaling-stroke"
          d={paths.land}
        />
      </defs>
      <rect
        width={views.global[2]}
        height={views.global[3]}
        fill={"url(#" + sea + ")"}
      />
      <path className="map-grid" d={grid} />
      <path className="map-grid equator" d={equator} />
      <g transform={"scale(" + 1 / paths.scale + ")"}>
        <use className="map-shelf" href={"#" + land} />
        <use className="map-land" href={"#" + land} />
        <path className="map-boundaries" d={paths.borders} fill="none" />
        <path className="map-lakes" d={paths.lakes} fillRule="evenodd" />
      </g>
    </g>
  );
});
