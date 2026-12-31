import { More } from "./ui/More";
import { GroupFilter } from "./governance/Groups";
import { useAccess } from "./shell/Access";
import { useState } from "react";
import { TrafficFilter } from "./governance/TrafficFilter";
import { phrase, txt } from "./locale";
import { type Row, type RecordItem } from "./models";
import { Table, Input } from "./ui/controls";
import { Button } from "./ui/button";
import { forms, type Form } from "./forms-model";
import { Reading } from "./ui/fields";
import { heading } from "./presentation/headings";
import { present } from "./presentation/records";
import { zone } from "./presentation/terms";
import { EmptyRecords } from "./ui/status";
import { Search } from "lucide-react";
export function Records({
  page,
  title,
  q,
  filter,
  visible,
  columns,
  can,
  edit,
  show,
}: {
  page: string;
  title: string;
  q: string;
  filter: (s: string) => void;
  visible: RecordItem[];
  columns: string;
  can: (p: string) => boolean;
  edit: (f: Form) => void;
  show: (r: Row) => void;
}) {
  const { canOpen } = useAccess();
  const [group, setGroup] = useState(""),
    [state, choose] = useState("");
  const rows = visible.filter(
    (r) => (!group || r.grp === group) && (!state || r.state === state),
  );
  const change = (r: RecordItem) => {
    const form = forms[page];
    const source = page === "roles" ? r : (r.settings as Row);
    edit({
      ...form,
      existing: true,
      values: Object.fromEntries(
        Object.entries(form.values).map(([k, v]) => [k, source[k] ?? v]),
      ),
    });
  };
  return (
    <>
      {page === "traffic" && <TrafficFilter />}
      <div className="toolbar">
        {["hosts", "nodes"].includes(page) && (
          <GroupFilter
            kind={page === "hosts" ? "host" : "node"}
            value={group}
            onChange={setGroup}
          />
        )}
        {page === "releases" && (
          <select
            aria-label={phrase("状态")}
            value={state}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">{txt("全部状态", "All states")}</option>
            {Array.from(new Set([...visible.map((r) => r.state), state]))
              .filter(Boolean)
              .map((k) => (
                <option key={k} value={k}>
                  {present("state", k, {}, page).text}
                </option>
              ))}
          </select>
        )}
        <Search size={17} />
        <Input
          aria-label={phrase("搜索")}
          value={q}
          onChange={(e) => filter(e.target.value)}
          placeholder={phrase("搜索") + title}
        />
        <span>
          {rows.length}
          {phrase("条记录")}
        </span>
      </div>
      {page === "notifications" && (
        <p className="record-note">
          {txt(
            "按发生时间列出历史告警和恢复，当前状态请查看监控总览。",
            "Alert and recovery history. Check Monitoring for current status.",
          )}{" "}
          · {zone}
        </p>
      )}
      {page === "audit-events" && (
        <p className="record-note">
          {txt(
            "操作时间按本地时区显示。展开详情可核对原始操作与时间。",
            "Times use your local zone. Open a record to verify its original operation and timestamp.",
          )}{" "}
          · {zone}
        </p>
      )}
      <section className={"scroll record-table " + page}>
        <Table className="data-table">
          <thead>
            <tr>
              {columns.split(" ").map((k) => (
                <th key={k}>{heading(k, page)}</th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr
                key={i}
                className="interactive"
                onClick={(e) => {
                  if (
                    (e.target as Element).closest("button,a,dialog") ||
                    window.getSelection()?.toString()
                  )
                    return;
                  const link = e.currentTarget.querySelector("a");
                  if (link) link.click();
                  else if (
                    page === "release-policies" ||
                    (page === "roles" && r.name !== "root")
                  )
                    change(r);
                  else show(r);
                }}
              >
                {columns.split(" ").map((k) => {
                  const value = present(k, r[k], r, page);
                  return (
                    <td
                      key={k}
                      data-label={heading(k, page)}
                      title={value.text}
                      className={
                        k === "at" || k === "seen" ? "date-cell" : undefined
                      }
                    >
                      {k === "id" && typeof r.online === "boolean" && (
                        <i
                          className={r.online ? "on" : ""}
                          role="img"
                          aria-label={
                            r.online ? phrase("在线") : phrase("离线")
                          }
                        />
                      )}
                      <Reading value={value} />
                    </td>
                  );
                })}
                <td>
                  {(page === "release-policies" ||
                    (page === "roles" && r.name !== "root")) && (
                    <Button variant="outline" onClick={() => change(r)}>
                      {phrase("编辑")}
                    </Button>
                  )}
                  {page === "display-grants" && (
                    <Button
                      variant="ghost"
                      onClick={() =>
                        edit({
                          title: phrase("确认撤销展示授权"),
                          path: "/display-grants/" + r.name + "/revoke",
                          values: {},
                        })
                      }
                    >
                      {phrase("撤销")}
                    </Button>
                  )}
                  {["nodes", "machines"].includes(page) && (
                    <More title={String(r.name ?? r.id)}>
                      {["rotate-key", "revoke"].map((action) => (
                        <Button
                          key={action}
                          variant="ghost"
                          onClick={() =>
                            edit({
                              title:
                                action === "revoke"
                                  ? phrase("确认撤销凭据")
                                  : phrase("确认轮换密钥"),
                              path: "/" + page + "/" + r.id + "/" + action,
                              values: {},
                            })
                          }
                        >
                          {action === "revoke"
                            ? phrase("撤销")
                            : phrase("轮换")}
                        </Button>
                      ))}
                    </More>
                  )}
                  {["hosts", "monitor", "subscriptions", "releases"].includes(
                    page,
                  ) ? (
                    <a href={"/" + page + "/" + r.id}>{phrase("详情")}</a>
                  ) : page === "nodes" ? (
                    <div className="inline-flex gap-1">
                      <Button variant="ghost" onClick={() => show(r)}>
                        {txt("就绪详情", "Readiness")}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() =>
                          edit({
                            title: phrase("修改节点"),
                            path: "/nodes/" + r.id,
                            method: "PATCH",
                            values: {
                              name: r.name,
                              address: r.address,
                              port: r.port,
                              grp: r.grp,
                              enabled: r.enabled,
                              machine: r.machine || "",
                              host: r.host || "",
                              service: r.service || "",
                              routes: r.routes,
                            },
                          })
                        }
                      >
                        {phrase("编辑")}
                      </Button>
                      {canOpen("releases") &&
                        can("deploy") &&
                        r.enabled === true &&
                        !r.revoked &&
                        !!r.host && (
                          <Button
                            onClick={() =>
                              edit({
                                ...forms.releases,
                                path: "/nodes/" + r.id + "/deploy-preview",
                              })
                            }
                          >
                            {phrase("发布")}
                          </Button>
                        )}
                    </div>
                  ) : (
                    <Button variant="ghost" onClick={() => show(r)}>
                      {phrase("查看")}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
        {!rows.length && (
          <EmptyRecords
            title={
              q
                ? phrase("没有匹配的记录")
                : page === "quota-events"
                  ? txt("暂无配额提醒", "No quota alerts")
                  : page === "traffic"
                    ? txt("暂无订阅流量记录", "No subscription traffic")
                    : phrase("尚无记录")
            }
            hint={
              q
                ? txt("试试其他关键词。", "Try another search.")
                : page === "quota-events"
                  ? txt(
                      "订阅用量达到配额时，提醒将出现在这里。",
                      "Alerts appear here when a subscription reaches its quota.",
                    )
                  : page === "traffic"
                    ? txt(
                        "这里仅统计节点上报的订阅用量。主机月流量请查看费用页。",
                        "Only subscription reports are counted here. See Billing for host traffic.",
                      )
                    : undefined
            }
          />
        )}
      </section>
    </>
  );
}
