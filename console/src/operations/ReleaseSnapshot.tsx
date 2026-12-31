import { txt, phrase } from "../locale";
import { operationName, optionName } from "../presentation/operations";
import { localTime } from "../presentation/terms";
import { Fields } from "../ui/fields";
import type { RecordItem, Row } from "../models";

export function ReleaseSnapshot({ release: r }: { release: RecordItem }) {
  const plan = r.plan,
    settings = plan?.settings as Row | undefined;
  const approvals = Object.entries(r.approvals ?? {});
  const history = (r.history ?? []) as Row[];
  const recovery = (plan as Row | undefined)?.recovery;
  const show = (v: unknown) => (v == null ? "—" : String(v));
  return (
    <div className="release-record">
      <h2>{txt("发布方案与策略快照", "Plan and policy snapshot")}</h2>
      <dl>
        {[
          [txt("服务与环境", "Service and environment"), r.scope],
          [
            txt("触发方式", "Trigger"),
            settings?.mode ? optionName(String(settings.mode)) : undefined,
          ],
          [
            txt("失败策略", "Failure handling"),
            settings?.strategy
              ? optionName(String(settings.strategy))
              : undefined,
          ],
          [
            txt("目标顺序", "Target order"),
            plan?.targets.map((t) => t.host).join(" → "),
          ],
          [
            txt("方案修订", "Policy revision"),
            (plan as Row | undefined)?.policy_rev,
          ],
          [
            txt("版本", "Version"),
            ((plan as Row | undefined)?.info as Row | undefined)?.version,
          ],
        ].map(([k, v]) => (
          <div key={String(k)}>
            <dt>{String(k)}</dt>
            <dd>{show(v)}</dd>
          </div>
        ))}
      </dl>
      {!!recovery && (
        <>
          <h2>{txt("人工恢复方案", "Manual recovery plan")}</h2>
          <Fields value={recovery} />
        </>
      )}
      <h2>{txt("审批与执行轨迹", "Decision and execution history")}</h2>
      <div className="scroll">
        <table className="data-table">
          <thead>
            <tr>
              {[
                txt("时间", "Time"),
                txt("操作人", "Actor"),
                phrase("操作"),
                phrase("主机"),
                txt("任务", "Task"),
                phrase("详情"),
              ].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              ...approvals.map(([action, entry]): Row => ({
                ...entry,
                action,
              })),
              ...history,
            ].map((e, i) => (
              <tr key={i}>
                <td>{localTime(e.at)}</td>
                <td>{show(e.by)}</td>
                <td>
                  {e.action === "fence"
                    ? txt("隔离核签", "Isolation attestation")
                    : e.action
                      ? operationName(String(e.action))
                      : e.unknown
                        ? txt("结果未知", "Unknown result")
                        : e.rollback
                          ? phrase("回滚")
                          : txt("执行", "Execution")}
                </td>
                <td>{show(e.host)}</td>
                <td>{show(e.task)}</td>
                <td>
                  <details>
                    <summary>{phrase("查看")}</summary>
                    <Fields value={e} />
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!history.length && !approvals.length && (
          <p className="hint">{phrase("尚无记录")}</p>
        )}
      </div>
      <details className="snapshot-details">
        <summary>
          {txt("完整参数与原始记录", "Full parameters and raw records")}
        </summary>
        <Fields value={r} />
      </details>
    </div>
  );
}
