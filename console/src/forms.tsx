import { useState } from "react";
import { Button } from "./ui/button";
import { request, base, type Row } from "./api";
import { Copy, X } from "lucide-react";
const fields: Record<string, string> = {
  host: "主机标识",
  machine: "机器编号（可留空）",
  targets: "逐目标规则（JSON 对象）",
  routes: "路由（JSON 数组）",
  grace: "启动宽限（秒）",
  timeout: "健康检查超时（秒）",
  group: "主机组",
  window: "汇总秒数（整除 3600，下一个 UTC 整点生效）",
  retention: "近期历史天数（缩短后会清除过期数据）",
  menus: "可见菜单路径（留空时按权限显示）",
  recipient: "本机接收人别名",
  priority: "告警等级",
  name: "名称",
  role: "角色",
  groups: "组名列表",
  permissions: "操作权限列表",
  enabled: "启用",
  scope: "流水线范围（服务/环境，可留空）",
  address: "地址",
  grp: "节点组",
  port: "端口",
  nodes: "节点编号",
  expires: "到期时间（Unix 秒，0 不限）",
  quota: "配额（字节，0 不限）",
  period: "周期（秒，0 不重置）",
  service: "服务",
  environment: "环境",
  hosts: "目标主机（按顺序）",
  mode: "触发方式",
  strategy: "失败策略",
  artifact: "制品编号",
  version: "版本",
  digest: "SHA-256",
  event: "流水线事件号",
  os: "目标系统",
  arch: "架构",
  kind: "制品类型",
  compatible: "确认数据兼容",
  config: "配置版本",
  policy: "启用能力",
  idle: "空闲采样（秒）",
  fast: "实时采样（秒）",
  failures: "连续失败次数",
  offline: "失联阈值（秒）",
  probes: "本地探测目标",
  max: "告警上限",
  channels: "通知渠道",
  recovery: "恢复通知",
  muteUntil: "静默截止（Unix 秒）",
  owner: "恢复负责人",
  steps: "恢复步骤",
  verify: "验证方式",
};
const selects: Row = {
  mode: ["manual", "auto", "approval"],
  strategy: ["pause", "all", "continue", "manual"],
  kind: ["package", "docker", "compose", "podman", "github"],
  os: ["linux", "macos"],
  arch: ["aarch64", "x86_64"],
};
export type Form = {
  title: string;
  path: string;
  values: Row;
  method?: string;
  send?: (v: Row) => Promise<any>;
};
export const forms: Record<string, Form> = {
  upgrades: {
    title: "逐台升级探针",
    path: "/upgrades",
    values: { hosts: [], version: "", digest: "" },
  },
  hosts: {
    title: "接入主机",
    path: "/enrollments",
    values: { host: "", group: "" },
  },
  nodes: {
    title: "添加节点",
    path: "/nodes",
    values: {
      name: "",
      address: "",
      port: 8388,
      grp: "",
      host: "",
      service: "",
      machine: "",
      routes: [],
    },
  },
  subscriptions: {
    title: "创建订阅",
    path: "/subscriptions",
    values: {
      name: "",
      nodes: [],
      groups: [],
      expires: 0,
      quota: 0,
      period: 0,
    },
  },
  roles: {
    title: "保存角色",
    path: "/roles",
    values: { name: "", permissions: [], groups: [], menus: [] },
  },
  grants: {
    title: "签发或替换账号密钥",
    path: "/grants",
    values: { name: "", role: "", enabled: true, scope: "" },
  },
  artifacts: {
    title: "登记制品",
    path: "/artifacts",
    values: {
      service: "",
      environment: "",
      version: "",
      digest: "",
      kind: "package",
      os: "linux",
      arch: "aarch64",
      config: "",
      event: "",
      compatible: false,
    },
  },
  "release-policies": {
    title: "配置发布策略",
    path: "/release-policies",
    method: "PUT",
    values: {
      service: "",
      environment: "",
      hosts: [],
      mode: "manual",
      strategy: "pause",
      grace: 1,
      timeout: 15,
    },
  },
  releases: {
    title: "预览发布",
    path: "/releases/preview",
    values: { artifact: 1 },
  },
};
export function Editor({
  form,
  done,
  close,
}: {
  form: Form;
  done: (r: Row) => void;
  close: () => void;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <div className="shade">
      <form
        className="dialog"
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const data: Row = {};
          for (const [k, v] of Object.entries(form.values)) {
            const val = String(fd.get(k) ?? "").trim();
            if (k === "targets" || k === "routes") {
              try {
                data[k] = JSON.parse(val);
              } catch {
                setError("请填写有效的 JSON");
                return;
              }
              continue;
            }
            if (
              form.path.startsWith("/nodes") &&
              ["machine", "host", "service"].includes(k)
            ) {
              data[k] = val ? (k === "machine" ? Number(val) : val) : null;
              continue;
            }
            data[k] = Array.isArray(v)
              ? val
                  .split(/[,， ]+/)
                  .filter(Boolean)
                  .map((x) => (k === "nodes" ? Number(x) : x))
              : typeof v === "number"
                ? Number(val)
                : typeof v === "boolean"
                  ? fd.has(k)
                  : val;
          }
          setBusy(true);
          try {
            done(
              await (form.send
                ? form.send(data)
                : request(form.path, data, form.method)),
            );
          } catch (e) {
            setError(String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2>
          {form.title}
          <Button
            type="button"
            variant="ghost"
            onClick={close}
            aria-label="关闭"
          >
            <X />
          </Button>
        </h2>
        {Object.entries(form.values).map(([k, v]) => (
          <label key={k}>
            {fields[k] || k}
            {k === "targets" || k === "routes" ? (
              <textarea name={k} defaultValue={JSON.stringify(v, null, 2)} />
            ) : selects[k] ? (
              <select name={k} defaultValue={v}>
                {selects[k].map((x: string) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            ) : typeof v === "boolean" ? (
              <input name={k} type="checkbox" defaultChecked={v} />
            ) : (
              <input
                name={k}
                required={
                  !Array.isArray(v) &&
                  k !== "scope" &&
                  !(
                    form.path.startsWith("/nodes") &&
                    ["host", "service", "machine"].includes(k)
                  )
                }
                defaultValue={Array.isArray(v) ? v.join(",") : v}
                placeholder={Array.isArray(v) ? "多项用逗号隔开" : ""}
                type={typeof v === "number" ? "number" : "text"}
              />
            )}
          </label>
        ))}
        {error && <p role="alert">{error}</p>}
        <Button disabled={busy}>{form.title}</Button>
      </form>
    </div>
  );
}
export function Output({
  data,
  close,
  edit,
}: {
  data: Row;
  close: () => void;
  edit: (f: Form) => void;
}) {
  const secret = data.link ? base + data.link : data.enrollment || data.key;
  return (
    <div className="shade">
      <section className="dialog">
        <h2>
          {secret ? "请保存凭据" : "操作结果"}
          <Button variant="ghost" onClick={close} aria-label="关闭">
            <X />
          </Button>
        </h2>
        {secret ? (
          <>
            <p>此凭据只显示一次，请存放到安全位置。</p>
            <pre>{secret}</pre>
            <Button onClick={() => navigator.clipboard.writeText(secret)}>
              <Copy />
              复制
            </Button>
          </>
        ) : (
          <pre>{JSON.stringify(data, null, 2)}</pre>
        )}
        {data.settings && data.targets && (
          <Button
            onClick={() =>
              edit({
                title: data.exception
                  ? "提交恢复方案并申请审批"
                  : "确认发起发布",
                values: data.exception
                  ? { owner: "", steps: "", verify: "" }
                  : {},
                path: "/releases",
                send: async (v) =>
                  request(
                    data.node_id
                      ? "/nodes/" + data.node_id + "/deploy"
                      : "/releases",
                    {
                      artifact: data.artifact,
                      recovery: data.exception ? v : undefined,
                    },
                  ),
              })
            }
          >
            继续发布
          </Button>
        )}
      </section>
    </div>
  );
}
