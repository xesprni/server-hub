import { useEffect, useState } from "react";
import type { Snapshot } from "../../telemetry";
import { txt } from "../../locale";

// Cache only the component, never account-scoped host data. A pending import
// must not delay filtering or switching between the other three views.
type WorldMap = typeof import("../../world").default;
let loaded: WorldMap | undefined;
export function MapView({ hosts }: { hosts: Snapshot[] }) {
  const [World, show] = useState<WorldMap | undefined>(() => loaded);
  const [failed, fail] = useState(false);
  useEffect(() => {
    if (World) return;
    let active = true;
    import("../../world").then(
      (mod) => {
        loaded = mod.default;
        if (active) show(() => mod.default);
      },
      () => {
        if (active) fail(true);
      },
    );
    return () => {
      active = false;
    };
  }, [World]);
  if (World) return <World hosts={hosts} />;
  if (failed)
    return (
      <section className="state-panel" role="alert">
        <p>
          {txt(
            "本地地图暂时无法加载，可切换到列表。",
            "Map unavailable. Switch to the list or reload.",
          )}
        </p>
        <button className="btn btn-secondary" onClick={() => location.reload()}>
          {txt("重新加载", "Reload")}
        </button>
      </section>
    );
  return <p role="status">{txt("正在读取本地地图…", "Loading local map…")}</p>;
}
