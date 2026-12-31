import { targetName } from "../telemetry";
import { Badge } from "./controls";
import { time } from "../models";
const labels: Record<string, string> = {
  id: "编号",
  scope: "服务与环境",
  step: "步骤",
  subscription: "订阅",
  at: "时间",
  rev: "修订",
  plan: "发布方案",
  approvals: "审批记录",
  history: "操作记录",
  state: "状态",
  service: "服务",
  host: "主机",
  source: "来源",
  target: "目标",
  data: "内容",
  settings: "设置",
  status: "状态",
  version: "版本",
  error: "错误",
  task: "任务",
  actor: "执行人",
  action: "操作",
  priority: "优先级",
  digest: "摘要",
  nodes: "节点",
  name: "名称",
  enabled: "启用",
  online: "在线",
  bytes: "字节",
  up: "上行",
  down: "下行",
  os: "系统",
  arch: "架构",
  value: "数值",
  previous: "上一版本",
  changed: "变更",
  info: "说明",
  size: "大小",
  by: "操作人",
  healthy: "健康",
  generation: "凭据版本",
  attempts: "尝试次数",
};
export function Fields({
  value,
  depth = 0,
}: {
  value: unknown;
  depth?: number;
}) {
  if (value == null) return <span>—</span>;
  if (typeof value === "boolean")
    return <Badge bad={!value}>{value ? "是" : "否"}</Badge>;
  if (typeof value !== "object")
    return (
      <span className="whitespace-pre-wrap break-all">{String(value)}</span>
    );
  if (depth > 8) return <span>已折叠深层数据</span>;
  if (Array.isArray(value))
    return value.length ? (
      <ol className="grid gap-3">
        {value.slice(0, 500).map((item, i) => (
          <li key={i} className="rounded-md border border-slate-200 p-3">
            <Fields value={item} depth={depth + 1} />
          </li>
        ))}
      </ol>
    ) : (
      <span>无记录</span>
    );
  const entries = Object.entries(value);
  return entries.length ? (
    <dl className="divide-y divide-slate-100">
      {entries.map(([k, v]) => (
        <div
          key={k}
          className="grid grid-cols-[minmax(4rem,24%)_minmax(0,1fr)] gap-2 py-2 text-sm"
        >
          <dt className="break-all text-slate-500">{labels[k] || k}</dt>
          <dd>
            {k === "source" && typeof v === "string" ? (
              targetName(v)
            ) : k === "at" && typeof v === "number" ? (
              time(v)
            ) : typeof v === "object" && v !== null && depth > 0 ? (
              <details>
                <summary className="cursor-pointer text-teal-800">展开</summary>
                <Fields value={v} depth={depth + 1} />
              </details>
            ) : (
              <Fields value={v} depth={depth + 1} />
            )}
          </dd>
        </div>
      ))}
    </dl>
  ) : (
    <span>已完成</span>
  );
}
