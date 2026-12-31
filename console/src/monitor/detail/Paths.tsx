import { english, phrase } from "../../locale";
import type { Snapshot } from "../../telemetry";
import type { Plot, series } from "../../series";
import type { ReactNode } from "react";
export function Paths({
  lines,
  host,
  plot,
}: {
  lines: ReturnType<typeof series>["lines"];
  host: Snapshot;
  plot: (item: Plot, prefix: string) => ReactNode;
}) {
  return (
    <>
      <h2>
        {phrase("线路质量")}
        <small>
          {english
            ? "Current status beside each path. Charts show the selected period."
            : "标题旁为当前状态，曲线显示所选时段。"}
        </small>
      </h2>
      {!lines.length && <p>{phrase("尚未选择本机允许探测的线路。")}</p>}
      <div className="charts lines">
        {lines.map((l) => {
          const current = host.lines?.find((x) => x.source === l.id);
          const state =
            !host.online || !current?.at
              ? phrase("缺测")
              : current.ok === false
                ? phrase("中断")
                : Number(current.ms) >= 180
                  ? phrase("偏慢")
                  : Number(current.loss) > 0
                    ? phrase("丢包")
                    : "";

          return (
            <section key={l.id}>
              <div className="line-title">
                {l.name}{" "}
                <small>
                  {["ct", "cu", "cm", "bgp", l.name].includes(l.id) ? "" : l.id}
                </small>
                <b className="hot" title={phrase("最近上报")}>
                  {state}
                </b>
              </div>
              {plot(l.latency, l.name + " " + l.id + " ")}
              {plot(l.loss, l.name + " " + l.id + " ")}
            </section>
          );
        })}
      </div>
    </>
  );
}
