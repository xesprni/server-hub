import { phrase } from "../locale";
import { targetName } from "../telemetry";
import { Badge } from "./controls";
import { time } from "../models";
const labels: Record<string, string> = {
  id: phrase("编号"),
  scope: phrase("服务与环境"),
  step: phrase("步骤"),
  subscription: phrase("订阅"),
  at: phrase("时间"),
  rev: phrase("修订"),
  plan: phrase("发布方案"),
  approvals: phrase("审批记录"),
  history: phrase("操作记录"),
  state: phrase("状态"),
  service: phrase("服务"),
  host: phrase("主机"),
  source: phrase("来源"),
  target: phrase("目标"),
  data: phrase("内容"),
  settings: phrase("设置"),
  status: phrase("状态"),
  version: phrase("版本"),
  error: phrase("错误"),
  task: phrase("任务"),
  actor: phrase("执行人"),
  action: phrase("操作"),
  priority: phrase("优先级"),
  digest: phrase("摘要"),
  nodes: phrase("节点"),
  name: phrase("名称"),
  enabled: phrase("启用"),
  online: phrase("在线"),
  bytes: phrase("字节"),
  up: phrase("上行"),
  down: phrase("下行"),
  os: phrase("系统"),
  arch: phrase("架构"),
  value: phrase("数值"),
  previous: phrase("上一版本"),
  changed: phrase("变更"),
  info: phrase("说明"),
  size: phrase("大小"),
  by: phrase("操作人"),
  healthy: phrase("健康"),
  generation: phrase("凭据版本"),
  attempts: phrase("尝试次数"),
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
    return <Badge bad={!value}>{value ? phrase("是") : phrase("否")}</Badge>;
  if (typeof value !== "object")
    return (
      <span className="whitespace-pre-wrap break-all">{String(value)}</span>
    );
  if (depth > 8) return <span>{phrase("已折叠深层数据")}</span>;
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
      <span>{phrase("无记录")}</span>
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
                <summary className="cursor-pointer text-teal-800">
                  {phrase("展开")}
                </summary>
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
    <span>{phrase("已完成")}</span>
  );
}
