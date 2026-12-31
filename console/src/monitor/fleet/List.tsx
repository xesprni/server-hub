import { groupName, regionName } from "./locations";
import { phrase, txt } from "../../locale";
import { type Snapshot, format, risk, lineName } from "../../telemetry";
import { Gauges, Rates, Usage } from "./Machine";
import { Pill } from "../../ui/status";
import { price, expiry, tone, regionCode } from "./metrics";
export function List({ rows }: { rows: Snapshot[] }) {
  return (
    <section className="table-card">
      <div className="table-scroll fleet-list">
        <table className="data-table">
          <thead>
            <tr>
              {[
                txt("主机 / 地区", "Host / Region"),
                phrase("状态"),
                txt("资源使用率", "Resources"),
                txt("实时带宽 / 本期流量", "Rates / Usage"),

                txt("线路延迟", "Latency"),
                txt("费用与续费", "Billing"),
                phrase("操作"),
              ].map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((h) => (
              <tr
                key={h.id}
                className="interactive"
                data-flip={h.id}
                onClick={(e) => {
                  if (
                    !(e.target as Element).closest("a") &&
                    !window.getSelection()?.toString()
                  )
                    e.currentTarget.querySelector("a")?.click();
                }}
              >
                <td>
                  <span className="region-code">{regionCode(h)}</span>{" "}
                  <a href={"/monitor/" + h.id} className="mono">
                    {h.id}
                  </a>
                  <br />
                  <small>
                    {h.asset?.region
                      ? regionName(h.asset.region)
                      : phrase("未定位")}{" "}
                    · {groupName(h.grp)}
                  </small>
                </td>
                <td>
                  <Pill tone={tone(h)}>{risk(h)}</Pill>
                </td>
                <td>
                  <Gauges h={h} />
                </td>
                <td>
                  <Rates h={h} />
                  <Usage h={h} />
                </td>
                <td>
                  {!h.lines?.length && <small>{phrase("未配置线路")}</small>}
                  {h.lines?.map((l) => (
                    <span className="block" key={l.source}>
                      {lineName(l.source, l.carrier)}{" "}
                      {h.online && l.at
                        ? l.ok
                          ? format(l.ms, " ms")
                          : phrase("中断")
                        : "—"}
                    </span>
                  ))}
                </td>
                <td>
                  {h.asset && (
                    <>
                      {price(h.asset)}
                      <br />
                      {expiry(h.asset)}
                    </>
                  )}
                </td>
                <td>
                  <a href={"/monitor/" + h.id}>{phrase("详情")}</a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
