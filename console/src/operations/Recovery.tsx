import type { Host } from "../models";
import type { Run } from "../forms-model";
import type { useHost } from "../hooks/useHost";
import { Button } from "../ui/button";
import { Input } from "../ui/controls";
import { txt, phrase } from "../locale";
import { Fence } from "./Fence";
export function Recovery({
  h,
  context,
  run,
  admin,
}: {
  h: Host;
  context: ReturnType<typeof useHost>;
  run: Run;
  admin: boolean;
}) {
  const { uncertain, changeTask, inspect, status } = context;
  const valid = /^[1-9][0-9]{0,18}$/.test(uncertain);
  return (
    <details className="recovery">
      <summary>
        {txt("未确认任务核实与双人隔离", "Verify uncertain tasks & isolate")}
      </summary>
      <p>
        {phrase(
          "核对当前状态不会再次执行原操作。核实完成前，相关发布保持阻断。",
        )}
      </p>
      <p className="hint">
        {h.revoked
          ? txt(
              "凭据已撤销，原任务查询和在线核实已不可用。请核对退役前保存的任务记录。",
              "Credentials revoked. Lookup and live inspection are unavailable. Verify the original records saved before retirement.",
            )
          : txt(
              "请先按原编号查结果，再对未知的写入或启停任务执行只读核实。",
              "Look up the original task before inspecting unknown file or service operations.",
            )}
      </p>
      <div className="actions">
        <Input
          inputMode="numeric"
          value={uncertain}
          aria-label={phrase("待核实任务编号")}
          placeholder={phrase("原任务编号")}
          onChange={(e) =>
            changeTask(e.target.value.replace(/[^0-9]/g, "").slice(0, 19))
          }
        />
        <Button
          disabled={!valid || h.revoked}
          variant="outline"
          onClick={() => run(status)}
        >
          {phrase("查询结果")}
        </Button>
        <Button
          disabled={!valid || h.revoked}
          variant="outline"
          onClick={() => run(inspect)}
        >
          {phrase("只读核实")}
        </Button>
        {admin && h.revoked && valid && (
          <Fence target={{ task: uncertain, host: h.id }} />
        )}
      </div>
    </details>
  );
}
