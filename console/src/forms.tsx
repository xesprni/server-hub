import { useState } from "react";
import { Button } from "./ui/button";
import { base, type Row } from "./api";
import { submit, type Form } from "./client/forms";
import { releases } from "./client/actions";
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
          setBusy(true);
          try {
            done(await submit(form, fd));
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
                send: (v) => releases.submit(data, v),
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
