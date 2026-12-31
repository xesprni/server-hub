import { useAccess } from "../shell/Access";
import { CreditCard } from "lucide-react";
import { useState } from "react";
import { phrase, txt } from "../locale";
import { type Snapshot, renewal } from "../telemetry";
import {
  spend,
  price,
  expiry,
  quota,
  regionCode,
} from "../monitor/fleet/metrics";
import { Usage } from "../monitor/fleet/Machine";
import { TableScroll } from "../ui/TableScroll";
import { EmptyRecords, Pill } from "../ui/status";
function exportRows(hosts: Snapshot[]) {
  const cell = (v: unknown) => {
    const value = String(v ?? "").replaceAll('"', '""');
    return '"' + (/^[=+@-]/.test(value) ? "'" : "") + value + '"';
  };
  const rows = [
    [
      "Host",
      "Region",
      "Price",
      "Currency",
      "Cycle",
      "Expires (UTC)",
      "Usage (bytes)",
      "Limit (bytes)",
    ],
    ...hosts.map((h) => [
      h.id,
      h.asset?.region,
      h.asset?.price,
      h.asset?.currency,
      h.asset?.cycle,
      h.asset?.expires ? new Date(h.asset.expires * 1000).toISOString() : "",
      h.traffic?.bytes,
      h.traffic?.limit,
    ]),
  ];
  const file = new Blob(
    ["\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n")],
    { type: "text/csv;charset=utf-8" },
  );
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = "host-billing.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export function Billing({ hosts }: { hosts: Snapshot[] }) {
  const { canOpen } = useAccess();
  const [filter, set] = useState("");
  const sorted = [...hosts].sort(
    (a, b) => (a.asset?.expires || Infinity) - (b.asset?.expires || Infinity),
  );
  const now = Date.now() / 1000;
  const groups = [
    {
      name: txt("月均费用", "Monthly estimate"),
      value: spend(hosts),
      rows: hosts,
    },
    {
      name: txt("年度估算", "Annual estimate"),
      value: spend(hosts, 12),
      rows: hosts,
    },
    {
      name: phrase("已到期"),
      tone: "crit",
      rows: sorted.filter((h) => h.asset?.expires && h.asset.expires <= now),
    },
    {
      name: txt("7 天内到期", "Due in 7 days"),
      tone: "warn",
      rows: sorted.filter(
        (h) =>
          h.asset?.expires &&
          h.asset.expires > now &&
          h.asset.expires <= now + 7 * 86400,
      ),
    },
    {
      name: phrase("流量预警"),
      tone: "warn",
      rows: sorted.filter((h) => quota(h).high),
    },
  ];
  const rows = groups.find((g) => g.name === filter)?.rows ?? sorted;
  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">
            {txt("费用、续费与月流量治理", "Billing, renewals and quotas")}
          </h1>
          <p className="page-head-sub">
            {txt(
              "按币种折算周期费用，不含一次性购买。主机计量与节点订阅分开。",
              "Recurring fees by currency. Host traffic excludes subscription accounting.",
            )}
          </p>
        </div>
        <button className="btn btn-secondary" onClick={() => exportRows(rows)}>
          <CreditCard />
          {txt("导出费用清单", "Export CSV")}
        </button>
      </div>
      <div className="command-strip">
        <div className="command-strip-top">
          <div className="fleet-kpi-row">
            {groups.map((g) => (
              <button
                key={g.name}
                aria-pressed={filter === g.name}
                className="fleet-kpi"
                onClick={() => set(filter === g.name || g.value ? "" : g.name)}
              >
                <span className="fleet-kpi-label">{g.name}</span>
                <span className={"fleet-kpi-val " + (g.tone ?? "")}>
                  {g.value ?? g.rows.length}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <TableScroll>
        <table className="data-table billing-table">
          <thead>
            <tr>
              {[
                txt("主机 / 区域", "Host / Region"),
                txt("价格与周期", "Price / Cycle"),
                txt("到期状态", "Renewal"),
                phrase("本期流量"),
                phrase("操作"),
              ].map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((h) => {
              const a = h.asset;
              return (
                <tr key={h.id}>
                  <td>
                    <span className="meta-chip region">{regionCode(h)}</span>{" "}
                    {canOpen("monitor") ? (
                      <a className="mono" href={"/monitor/" + h.id}>
                        {h.id}
                      </a>
                    ) : (
                      h.id
                    )}
                  </td>
                  <td className="mono">{a ? price(a) : "—"}</td>
                  <td>
                    {a?.expires ? (
                      <Pill
                        tone={
                          a.expires <= now ? "crit" : renewal(a) ? "warn" : "ok"
                        }
                      >
                        {expiry(a)}
                      </Pill>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <Usage h={h} />
                  </td>
                  <td>
                    {canOpen("monitor") && (
                      <a
                        className="btn btn-sm btn-secondary"
                        href={"/monitor/" + h.id}
                      >
                        {txt("管理主机", "Manage host")}
                      </a>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
      {!rows.length && <EmptyRecords title={phrase("没有匹配的记录")} />}
    </>
  );
}
