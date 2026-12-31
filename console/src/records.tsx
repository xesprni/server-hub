import { phrase } from "./locale";
import { type Row, type RecordItem, time } from "./models";
import { Table, Input, Badge } from "./ui/controls";
import { Button } from "./ui/button";
import { forms, type Form } from "./forms-model";
import { targetName } from "./telemetry";
import { Search } from "lucide-react";
const labels: Record<string, string> = {
  owner: phrase("所有者"),
  revoked: phrase("已撤销"),
  generation: phrase("凭据版本"),
  id: phrase("编号"),
  source: phrase("目标"),
  host: phrase("主机"),
  hosts: phrase("升级顺序"),
  step: phrase("已处理"),
  priority: phrase("级别"),
  status: phrase("状态"),
  attempts: phrase("邮件尝试"),
  delivered: phrase("邮件送达"),
  period_start: phrase("周期开始"),
  used: phrase("已用 B"),
  grp: phrase("主机组"),
  os: phrase("系统"),
  arch: phrase("架构"),
  version: phrase("版本"),
  seen: phrase("最近连接"),
  policy: phrase("已启用"),
  scope: phrase("服务与环境"),
  actor: phrase("操作者"),
  artifact: phrase("制品"),
  state: phrase("状态"),
  cursor: phrase("批次"),
  event: phrase("事件"),
  rev: phrase("修订版"),
  settings: phrase("设置"),
  name: phrase("名称"),
  address: phrase("地址"),
  port: phrase("端口"),
  enabled: phrase("已启用"),
  active: phrase("生效中"),
  expires: phrase("到期时间"),
  up: phrase("上行 B"),
  down: phrase("下行 B"),
  quota: phrase("配额 B"),
  subscription: phrase("订阅"),
  node: phrase("节点"),
  total: phrase("合计 B"),
  reports: phrase("上报数"),
  unkeyed: phrase("待核对"),
  permissions: phrase("权限"),
  groups: phrase("授权组"),
  role: phrase("角色"),
  at: phrase("时间"),
  action: phrase("操作"),
  target: phrase("目标"),
  result: phrase("结果"),
};
const display = (k: string, v: unknown) =>
  v == null
    ? "—"
    : k === "source" && typeof v === "string"
      ? targetName(v)
      : k === "seen" ||
          k === "expires" ||
          k === "delivered" ||
          k === "period_start" ||
          (k === "at" && typeof v === "number")
        ? time(Number(v))
        : k === "at"
          ? new Date(String(v)).toLocaleString()
          : Array.isArray(v)
            ? v.join(" · ")
            : typeof v === "boolean"
              ? v
                ? phrase("是")
                : phrase("否")
              : typeof v === "object"
                ? JSON.stringify(v)
                : String(v);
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
  return (
    <>
      {page === "traffic" && (
        <form className="actions">
          <Input name="subscription" placeholder={phrase("订阅编号")} />
          <Input name="node" placeholder={phrase("节点编号")} />
          <Input name="from" placeholder={phrase("开始时间（Unix 秒）")} />
          <Input name="until" placeholder={phrase("结束时间（Unix 秒）")} />
          <Button
            onClick={(e) => {
              e.preventDefault();
              const params = new URLSearchParams();
              new FormData(e.currentTarget.form!).forEach((v, k) => {
                if (v) params.set(k, String(v));
              });
              location.search = params.toString();
            }}
          >
            {phrase("筛选")}
          </Button>
        </form>
      )}
      <div className="toolbar">
        <Search size={17} />
        <Input
          aria-label={phrase("搜索")}
          value={q}
          onChange={(e) => filter(e.target.value)}
          placeholder={phrase("搜索") + title}
        />
        <span>
          {visible.length}
          {phrase("条记录")}
        </span>
      </div>
      <section className="scroll">
        <Table className="data-table">
          <thead>
            <tr>
              {columns.split(" ").map((k) => (
                <th key={k}>
                  {page === "nodes" && k === "grp"
                    ? phrase("节点组")
                    : labels[k]}
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {visible.map((r, i) => (
              <tr key={i}>
                {columns.split(" ").map((k) => (
                  <td key={k} data-label={labels[k]} title={display(k, r[k])}>
                    {k === "id" && "online" in r && (
                      <i
                        className={r.online ? "on" : ""}
                        role="img"
                        aria-label={r.online ? phrase("在线") : phrase("离线")}
                        title={r.online ? phrase("在线") : phrase("离线")}
                      />
                    )}
                    {[
                      "state",
                      "status",
                      "enabled",
                      "active",
                      "revoked",
                    ].includes(k) ? (
                      <Badge
                        bad={
                          [
                            "failed",
                            "unknown",
                            "blocked",
                            "offline",
                            "stalled",
                          ].includes(String(r[k])) ||
                          (k === "revoked" && r[k] === true)
                        }
                      >
                        {display(k, r[k])}
                      </Badge>
                    ) : (
                      display(k, r[k])
                    )}
                  </td>
                ))}
                <td>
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
                    <div className="flex gap-2">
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
                    </div>
                  )}
                  {["hosts", "monitor", "subscriptions", "releases"].includes(
                    page,
                  ) ? (
                    <a href={"/" + page + "/" + r.id}>{phrase("详情")}</a>
                  ) : page === "nodes" ? (
                    <div className="flex gap-2">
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
                      {can("deploy") && !!r.host && (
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
        {!visible.length && (
          <p className="p-12 text-center">
            {q ? phrase("没有匹配的记录") : phrase("尚无记录")}
          </p>
        )}
      </section>
    </>
  );
}
