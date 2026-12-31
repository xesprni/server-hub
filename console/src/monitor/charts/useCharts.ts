import { readPreference, savePreference } from "../../preferences";
import { useEffect, useMemo, useState } from "react";
import type { Plot } from "../../series";
import { locate, timeline, type Marker } from "./timeline";
import { sampleAt } from "../../chart";

const preference = "server-hub:detail-chart-sync";
type Brush = { pointer: number; start: number; x: number; visible?: boolean };
type Selection = { owner: string; marker: Marker; brush?: Brush };

export function useCharts(
  groups: Map<string, Plot[]>,
  axis: number[],
  live: boolean,
  waiting: boolean,
) {
  const [linked, setLinked] = useState(
    () => readPreference(preference) === "true",
  );
  const [windows, setWindows] = useState<Record<string, number[]>>({});
  const [selection, select] = useState<Selection>();
  // A replacement stream starts with no retained samples or selection.
  useEffect(() => {
    if (waiting) {
      select(undefined);
      setWindows({});
    }
  }, [waiting]);
  const views = useMemo(() => {
    const result = new Map<string, ReturnType<typeof timeline>>();
    for (const [id, items] of groups) {
      const zoom =
        windows[id] ??
        (id === "inspector" && items[0] ? windows[items[0].id] : undefined) ??
        windows.all;
      result.set(id, timeline(items, axis, zoom));
    }
    return result;
  }, [groups, axis, windows]);

  // A single owner publishes a time. Recipients never feed a snapped
  // coordinate or an old blur/leave event back into the selection.
  const owner = selection && views.get(selection.owner);
  const position =
    owner && selection && !waiting
      ? locate(owner, selection.marker, live)
      : undefined;
  function controls(id: string) {
    const view = views.get(id)!;
    const local = selection?.owner === id;
    const current =
      (linked || local) &&
      position &&
      position.at >= view.axis[0] &&
      position.at <= view.axis[1]
        ? position
        : undefined;
    return {
      ...view,
      live,
      waiting,
      linked,
      cursor: current?.at,
      read: (item: Plot) =>
        sampleAt(item.points, current?.at, current?.observed),
      // A linked sample may be inside this zoom while its pointer is just outside.
      guide:
        current?.guide == null
          ? undefined
          : Math.max(view.axis[0], Math.min(view.axis[1], current.guide)),
      brush: local ? selection.brush : undefined,
      move(marker?: Marker, brush?: Brush) {
        if (
          local &&
          !brush &&
          !selection.brush &&
          marker &&
          "fraction" in marker &&
          "fraction" in selection.marker
        ) {
          const next = locate(view, marker, live);
          if (
            next.at === current?.at &&
            current.observed === next.observed &&
            current.guide === next.guide
          )
            return;
        }
        select((old) =>
          marker
            ? { owner: id, marker, brush }
            : old?.owner === id
              ? undefined
              : old,
        );
      },
      zoom(a: number, b: number) {
        select(undefined);
        const span = [Math.min(a, b), Math.max(a, b)];
        setWindows((old) => (linked ? { all: span } : { ...old, [id]: span }));
      },
    };
  }
  function reset() {
    select(undefined);
    setWindows({});
  }
  return {
    linked,
    controls,
    reset,
    zoomed: Object.keys(windows).length > 0,
    clear(id?: string) {
      select(undefined);
      if (id)
        setWindows((old) => {
          const next = { ...old };
          delete next[id];
          return next;
        });
    },
    toggle() {
      select(undefined);
      setLinked(!linked);
      savePreference(preference, String(!linked));
    },
  };
}

export type ChartControls = ReturnType<typeof useCharts>["controls"];
export type WindowControls = ReturnType<ChartControls>;
