import { type Row, request, time } from "./api";
import { Button } from "./ui/button";
import { forms, type Form } from "./forms";
import { Search } from "lucide-react";
const labels: Row = {
  id: "编号",
  source: "目标",
  host: "主机",
  hosts: "升级顺序",
  step: "已处理",
  priority: "级别",
  status: "状态",
  attempts: "邮件尝试",
  delivered: "邮件送达",
  period_start: "周期开始",
  used: "已用 B",
  grp: "主机组",
  os: "系统",
  arch: "架构",
  version: "版本",
  seen: "最近连接",
  policy: "已启用",
  scope: "服务与环境",
  actor: "操作者",
  artifact: "制品",
  state: "状态",
  cursor: "批次",
  event: "事件",
  rev: "修订版",
  settings: "设置",
  name: "名称",
  address: "地址",
  port: "端口",
  enabled: "已启用",
  active: "生效中",
  expires: "到期时间",
  up: "上行 B",
  down: "下行 B",
  quota: "配额 B",
  subscription: "订阅",
  node: "节点",
  total: "合计 B",
  reports: "上报数",
  unkeyed: "待核对",
  permissions: "权限",
  groups: "授权组",
  role: "角色",
  at: "时间",
  action: "操作",
  target: "目标",
  result: "结果",
};
const display = (k: string, v: any) =>
  v == null
    ? "—"
    : k === "seen" ||
        k === "expires" ||
        k === "delivered" ||
        k === "period_start" ||
        (k === "at" && typeof v === "number")
      ? time(v)
      : k === "at"
        ? new Date(v).toLocaleString()
        : Array.isArray(v)
          ? v.join(" · ")
          : typeof v === "boolean"
            ? v
              ? "是"
              : "否"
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
  visible: Row[];
  columns: string;
  can: (p: string) => boolean;
  edit: (f: Form) => void;
  show: (r: Row) => void;
}) {
  return (
    <>
      {page === "traffic" && (
        <form className="actions">
          <input name="subscription" placeholder="订阅编号" />
          <input name="node" placeholder="节点编号" />
          <input name="from" placeholder="开始时间（Unix 秒）" />
          <input name="until" placeholder="结束时间（Unix 秒）" />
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
            筛选
          </Button>
        </form>
      )}
      <div className="toolbar">
        <Search size={17} />
        <input
          aria-label="搜索"
          value={q}
          onChange={(e) => filter(e.target.value)}
          placeholder={"搜索" + title}
        />
        <span>{visible.length} 条记录</span>
      </div>
      <section className="scroll">
        <table>
          <thead>
            <tr>
              {columns.split(" ").map((k) => (
                <th key={k}>
                  {page === "nodes" && k === "grp" ? "节点组" : labels[k]}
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
                        aria-label={r.online ? "在线" : "离线"}
                        title={r.online ? "在线" : "离线"}
                      />
                    )}
                    {display(k, r[k])}
                  </td>
                ))}
                <td>
                  {["hosts", "monitor", "subscriptions", "releases"].includes(
                    page,
                  ) ? (
                    <a href={"/" + page + "/" + r.id}>详情</a>
                  ) : page === "nodes" ? (
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        onClick={() =>
                          edit({
                            title: "修改节点",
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
                        编辑
                      </Button>
                      {can("deploy") && r.host && (
                        <Button
                          onClick={() =>
                            edit({
                              ...forms.releases,
                              path: "/nodes/" + r.id + "/deploy-preview",
                            })
                          }
                        >
                          发布
                        </Button>
                      )}
                    </div>
                  ) : (
                    <Button variant="ghost" onClick={() => show(r)}>
                      查看
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!visible.length && (
          <p className="p-12 text-center">
            {q ? "没有匹配的记录" : "尚无记录"}
          </p>
        )}
      </section>
    </>
  );
}
