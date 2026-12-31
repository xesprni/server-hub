import { useQuery } from "../hooks/useQuery";
import type { Host } from "../models";
import { txt, phrase } from "../locale";
import { Button } from "../ui/button";
import type { RecordItem } from "../models";
import type { Run } from "../forms-model";
import { present } from "../presentation/records";
import type { useDetail } from "../hooks/useDetail";
import { useAccess } from "../shell/Access";
import { Fence } from "./Fence";

export function ReleaseActions({
  current,
  details,
  ask,
  busy,
  run,
  refresh,
}: {
  current: RecordItem;
  details: ReturnType<typeof useDetail>;
  ask: (message: string) => Promise<boolean>;
  busy: boolean;
  run: Run;
  refresh: () => void;
}) {
  const { can, canOpen } = useAccess();
  const { actions, decide } = details;
  const plan = current.plan;
  const host = plan?.targets[current.cursor ?? 0]?.host;
  const last = current.history?.at(-1);
  const target = useQuery<Host>(
    host && current.state === "unknown" && canOpen("hosts")
      ? "/hosts/" + encodeURIComponent(host)
      : undefined,
  );
  const blocked =
    !!target.data &&
    (target.data.revoked ||
      !target.data.caps.includes("deploy") ||
      !target.data.policy.includes("deploy"));
  const cannotInspect =
    target.loading || !!target.error || blocked || !last?.task;
  const prior =
    last?.action === "fence" && last.task && last.by && last.evidence
      ? { by: last.by, evidence: last.evidence, rev: last.rev }
      : undefined;
  const names: Record<string, string> = {
    start: phrase("执行已批准发布"),
    inspect: txt("只读核实", "Inspect only"),
    approve: txt("批准发布", "Approve release"),
    reject: phrase("拒绝"),
    exception: phrase("批准恢复例外"),
    retry:
      current.state === "blocked"
        ? txt("重试回滚", "Retry rollback")
        : txt("重试当前批", "Retry batch"),
    skip: phrase("跳过"),
    rollback: phrase("回滚"),
    abort: phrase("终止"),
  };
  return (
    <section>
      <div className="release-flow">
        <span>
          {String(current.scope)} · #{String(current.artifact)}
        </span>
        <span>
          {txt("发起人", "Requested by")} · {current.actor}
        </span>
        <span>
          {txt("已处理", "Cursor")} {current.cursor ?? 0} /{" "}
          {plan?.targets.length ?? 0}
        </span>
        <strong>
          {present("state", current.state, current, "releases").text}
        </strong>
      </div>
      {current.state === "unknown" && (
        <p className="attention">
          {txt(
            "结果未知，禁止重发。优先只读核实，永久退役后才可双人隔离。",
            "Unknown result. Do not retry. Inspect first. Isolation requires permanent retirement.",
          )}
        </p>
      )}
      {current.state === "unknown" && blocked && (
        <p className="hint">
          {txt(
            "主机凭据已撤销或部署权限受限，无法在线核实。",
            "Live inspection requires an active host with deployment access.",
          )}
        </p>
      )}
      <div className="actions">
        {actions.map((action) => (
          <Button
            key={action}
            disabled={busy || (action === "inspect" && cannotInspect)}
            variant={
              ["start", "approve", "exception", "retry"].includes(action)
                ? "default"
                : "outline"
            }
            className={
              ["reject", "abort"].includes(action) ? "danger-outline" : ""
            }
            onClick={async () => {
              if (
                await ask(
                  phrase("确认执行 ") +
                    names[action] +
                    " · #" +
                    current.id +
                    " ?",
                )
              )
                run(() => decide(action));
            }}
          >
            {names[action]}
          </Button>
        ))}
        {current.state === "unknown" &&
          can("admin") &&
          host &&
          last?.task &&
          plan?.settings.service && (
            <Fence
              target={{
                host,
                release: String(current.id),
                service: plan.settings.service,
                task: String(last.task),
                prior,
              }}
              refresh={refresh}
            />
          )}
      </div>
    </section>
  );
}
