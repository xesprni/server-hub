import { txt } from "../locale";
import { Pill } from "../ui/status";
import { useConfirmation } from "../ui/confirmation";
import type { RecordItem } from "../models";
import type { Run, Form } from "../forms-model";
import { forms } from "../forms-model";
import { useDisplay } from "./useDisplay";
export function DisplayAccess({
  rows,
  edit,
  run,
}: {
  rows: RecordItem[];
  edit: (form: Form) => void;
  run: Run;
}) {
  const { ask, dialog } = useConfirmation();
  const { disable, active } = useDisplay(rows);
  return (
    <div className="panel mb-4">
      {dialog}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="chip-group">
          <strong>
            {txt(
              "只读状态屏与桌面小组件",
              "Read-only display and desktop widget",
            )}
          </strong>
          <Pill tone={active ? "ok" : "offline"}>
            {active
              ? txt("已授权", "Active") + " " + active
              : txt("未开放", "Disabled")}
          </Pill>
        </div>
        <div className="chip-group">
          <button
            className="btn btn-primary"
            onClick={async () => {
              if (
                await ask(
                  txt(
                    "为选定主机组签发展示授权？同名授权会被替换，原访问将失效。",
                    "Issue access to selected groups? Reusing a name replaces the previous grant.",
                  ),
                )
              )
                edit(forms["display-grants"]);
            }}
          >
            {txt("签发展示授权", "Issue display access")}
          </button>
          {!!active && (
            <button
              className="btn btn-danger-soft"
              onClick={async () => {
                if (
                  await ask(
                    txt(
                      "撤销所有展示授权？已连接的状态屏和小组件将停止显示。",
                      "Revoke all display access? Connected boards and widgets will close.",
                    ),
                  )
                )
                  run(disable);
              }}
            >
              {txt("撤销全部授权", "Revoke all")}
            </button>
          )}
        </div>
      </div>
      <p className="hint">
        {txt(
          "仅登录独立展示站点后可见。仅展示组内匿名序号、在线状态、CPU、内存和磁盘。请勿共享控制台或探针凭据。",
          "The isolated display only shows anonymous ordinals, status, CPU, memory and disk for allowed groups. Use a dedicated display code.",
        )}
      </p>
    </div>
  );
}
