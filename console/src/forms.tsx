import { useFormDraft } from "./hooks/useDraft";
import { GroupField } from "./governance/Groups";
import { Choices } from "./governance/Choices";
import { optionName, systemName } from "./presentation/operations";
import { domain } from "./presentation/records";
import { txt, phrase } from "./locale";
import { AssetFields } from "./governance/AssetFields";
import { RuleFields } from "./ruleFields";
import { Button } from "./ui/button";
import { Dialog, Input, NativeSelect } from "./ui/controls";
import { Fields } from "./ui/fields";
import { useEditor, useOutput } from "./hooks/useForms";
import type { Form } from "./forms-model";
import type { Row } from "./models";
import { Copy, X } from "lucide-react";
const fields: Record<string, string> = {
  warning: txt(
    "流量提醒线（占月限额的百分比）",
    "Usage warning (% of monthly quota)",
  ),
  limitGB: phrase("服务器月限额（GB，0 不限，与节点订阅分开）"),
  reset: phrase("重置日（UTC 1 至 31，短月取月末）"),
  adjustGB: phrase("当期校正总量（GB，可负，替换原值）"),
  renew: phrase("将相同校正量重新应用到本期"),
  host: phrase("主机标识"),
  machine: phrase("机器编号（可留空）"),
  targets: phrase("逐目标规则（JSON 对象）"),
  routes: phrase("路由（JSON 数组）"),
  grace: phrase("启动宽限（秒）"),
  timeout: phrase("健康检查超时（秒）"),
  group: phrase("主机组"),
  window: phrase("汇总秒数（整除 3600，下一个 UTC 整点生效）"),
  retention: phrase("近期历史天数（缩短后会清除过期数据）"),
  menus: phrase("可见菜单路径（留空时按权限显示）"),
  recipient: phrase("本机接收人别名"),
  priority: phrase("告警等级"),
  days: phrase("有效天数（1 至 365）"),
  name: phrase("名称"),
  role: phrase("角色"),
  groups: phrase("组名列表"),
  permissions: phrase("操作权限列表"),
  enabled: phrase("启用"),
  scope: phrase("流水线范围（服务/环境，可留空）"),
  address: phrase("地址"),
  grp: txt("业务权限范围", "Access group"),
  port: phrase("端口"),
  region_code: txt("地区代码", "Region code"),
  nodes: phrase("节点编号"),
  expires: phrase("到期时间（Unix 秒，0 不限）"),
  quota: phrase("配额（字节，0 不限）"),
  period: phrase("周期（秒，0 不重置）"),
  service: phrase("服务"),
  environment: phrase("环境"),
  hosts: phrase("目标主机（按顺序）"),
  mode: phrase("触发方式"),
  strategy: phrase("失败策略"),
  artifact: phrase("制品编号"),
  version: phrase("版本"),
  digest: "SHA-256",
  event: phrase("流水线事件号"),
  os: phrase("目标系统"),
  arch: phrase("架构"),
  kind: phrase("制品类型"),
  compatible: phrase("确认数据兼容"),
  config: phrase("配置版本"),
  policy: phrase("启用能力"),
  idle: phrase("空闲采样（秒）"),
  fast: phrase("实时采样（秒）"),
  failures: phrase("连续失败次数"),
  offline: phrase("失联阈值（秒）"),
  probes: phrase("本地探测目标"),
  resources: phrase(
    "额外趋势和告警指标（memory、gpu、rx、tx、disk、load、processes、connections）",
  ),
  max: phrase("告警上限"),
  channels: phrase("通知渠道"),
  recovery: phrase("恢复通知"),
  muteUntil: phrase("静默截止（Unix 秒）"),
  owner: phrase("恢复负责人"),
  steps: phrase("恢复步骤"),
  verify: phrase("验证方式"),
};
const selects: Record<string, string[]> = {
  mode: ["manual", "auto", "approval"],
  strategy: ["pause", "all", "continue", "manual"],
  kind: ["package", "docker", "compose", "podman", "github"],
  os: ["linux", "macos"],
  arch: ["aarch64", "x86_64"],
};
function Dismiss() {
  return (
    <Button
      type="button"
      variant="ghost"
      data-dismiss
      className="btn-icon"
      aria-label={phrase("关闭")}
    >
      <X />
    </Button>
  );
}
export function Editor({
  form,
  done,
  close,
}: {
  form: Form;
  done: (r: Row) => void;
  close: () => void;
}) {
  const { save, error, busy } = useEditor(form, done);
  const draft = useFormDraft(form.editor === "rules");
  return (
    <Dialog
      drawer={
        form.path !== "/monitor-settings" && Object.keys(form.values).length > 0
      }
      canDismiss={() => !busy && draft.allow()}
      title={form.title}
      close={close}
    >
      <form
        ref={draft.capture}
        onInput={draft.track}
        onChange={draft.track}
        onClick={draft.track}
        className="dialog"
        onSubmit={async (e) => {
          e.preventDefault();
          await save(new FormData(e.currentTarget));
        }}
      >
        <h2>
          {form.title}
          <Dismiss />
        </h2>
        {form.notice && (
          <p className="attention" role="status">
            {form.notice}
          </p>
        )}
        {form.path === "/grants" && (
          <p className="attention">
            {txt(
              "每次保存都会换发密钥并撤销旧会话，停用账号也一样。",
              "Every save rotates the key and revokes existing sessions, including when disabling this account.",
            )}
          </p>
        )}
        {form.path === "/release-policies" && (
          <p className="hint">
            {txt(
              "手动触发需要操作员发起。失败策略选手动时会原地暂停，等待处理。",
              "Manual trigger requires an operator. Manual failure handling pauses in place.",
            )}
          </p>
        )}
        {form.editor === "asset" ? (
          <AssetFields
            asset={form.values.asset as import("./telemetry").Asset}
          />
        ) : form.editor === "rules" ? (
          <RuleFields host={form.host} rules={form.values} />
        ) : (
          Object.entries(form.values).map(([k, v]) =>
            k === "node_group_ids" && form.nodeGroups ? (
              <fieldset key={k} className="directory">
                <legend>{txt("节点分组", "Node groups")}</legend>
                <div className="checks">
                  {form.nodeGroups.map((g) => (
                    <label key={g.id}>
                      <input
                        type="checkbox"
                        name={k}
                        value={g.id}
                        defaultChecked={(v as number[]).includes(g.id)}
                      />
                      {g.name}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : k === "routes" && form.path.startsWith("/nodes") ? (
              <details key={k}>
                <summary>{txt("高级路由设置", "Advanced routing")}</summary>
                <textarea name={k} defaultValue={JSON.stringify(v, null, 2)} />
              </details>
            ) : ["group", "groups", "grp"].includes(k) ? (
              <GroupField
                key={k}
                kind={
                  k === "grp" || form.path.startsWith("/subscriptions")
                    ? "node"
                    : "host"
                }
                name={k}
                value={v}
                label={fields[k]}
              />
            ) : ["permissions", "menus", "policy"].includes(k) ? (
              <Choices
                key={k}
                name={k}
                label={fields[k]}
                values={v as string[]}
                caps={form.caps}
              />
            ) : (
              <label key={k}>
                {fields[k] || k}
                {k === "targets" || k === "routes" ? (
                  <textarea
                    name={k}
                    defaultValue={JSON.stringify(v, null, 2)}
                  />
                ) : selects[k] ? (
                  <NativeSelect name={k} defaultValue={String(v)}>
                    {selects[k].map((x: string) => (
                      <option key={x} value={x}>
                        {k === "os" ? systemName(x) : optionName(x)}
                      </option>
                    ))}
                  </NativeSelect>
                ) : typeof v === "boolean" ? (
                  <Input name={k} type="checkbox" defaultChecked={v} />
                ) : (
                  <Input
                    name={k}
                    readOnly={
                      !!form.existing &&
                      (form.path === "/roles"
                        ? k === "name"
                        : ["service", "environment"].includes(k))
                    }
                    required={
                      !Array.isArray(v) &&
                      k !== "scope" &&
                      !(
                        form.path.startsWith("/nodes") &&
                        ["host", "service", "machine"].includes(k)
                      )
                    }
                    defaultValue={
                      Array.isArray(v) ? v.join(",") : String(v ?? "")
                    }
                    placeholder={
                      Array.isArray(v) ? phrase("多项用逗号隔开") : ""
                    }
                    step={k.endsWith("GB") ? "any" : undefined}
                    min={
                      k === "window"
                        ? 60
                        : k === "days" ||
                            k === "retention" ||
                            k === "reset" ||
                            k === "warning"
                          ? 1
                          : k === "limitGB"
                            ? 0
                            : undefined
                    }
                    max={
                      k === "days" || k === "retention"
                        ? 365
                        : k === "window"
                          ? 3600
                          : k === "reset"
                            ? 31
                            : k === "warning"
                              ? 100
                              : undefined
                    }
                    type={
                      typeof v === "number" || form.path === "/monitor-settings"
                        ? "number"
                        : "text"
                    }
                  />
                )}
              </label>
            ),
          )
        )}
        {error && <p role="alert">{error}</p>}
        <Button
          variant={form.path.endsWith("/revoke") ? "destructive" : "default"}
          disabled={busy}
        >
          {form.title}
        </Button>
      </form>
    </Dialog>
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
  const { secret, notice, copy, send } = useOutput(data);
  const area = domain(data);
  const title = secret
    ? phrase("请保存凭据")
    : area === "audit-events"
      ? txt("审计详情", "Audit details")
      : area === "usage"
        ? phrase("监控用量")
        : area === "notifications" ||
            (Array.isArray(data.data) &&
              data.data.length &&
              data.data.every(
                (event) =>
                  event &&
                  typeof event === "object" &&
                  domain(event) === "notifications",
              ))
          ? txt("告警事件详情", "Incident details")
          : phrase("操作结果");
  return (
    <Dialog drawer={!secret && !data.settings} title={title} close={close}>
      <section className="dialog">
        <h2>
          {title}
          <Dismiss />
        </h2>
        {secret ? (
          <>
            <p>{phrase("此凭据只显示一次，请存放到安全位置。")}</p>
            {data.id != null && (
              <p>
                {phrase("编号")}
                <strong>{String(data.id)}</strong>
              </p>
            )}
            <p className="select-all break-all rounded-lg p-3 font-mono">
              {secret}
            </p>
            <p role="status">{notice}</p>
            <Button onClick={copy}>
              <Copy />
              {phrase("复制")}
            </Button>
          </>
        ) : (
          <Fields value={data} />
        )}
        {Boolean(data.settings && data.targets) && (
          <Button
            onClick={() =>
              edit({
                title: data.exception
                  ? phrase("提交恢复方案并申请审批")
                  : phrase("确认发起发布"),
                values: data.exception
                  ? { owner: "", steps: "", verify: "" }
                  : {},
                path: "/releases",
                send,
              })
            }
          >
            {phrase("继续发布")}
          </Button>
        )}
      </section>
    </Dialog>
  );
}
