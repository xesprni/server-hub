import { More } from "../ui/More";
import { phrase, txt } from "../locale";
import { Reading } from "../ui/fields";
import {
  blockReason,
  engineName,
  serviceState,
} from "../presentation/operations";
import type { Instance, Host } from "../models";
import type { Run } from "../forms-model";
import type { useHost } from "../hooks/useHost";
type Context = ReturnType<typeof useHost>;
export function Services({
  h,
  configure,
  items,
  loadingError,
  adopt,
  runTask,
  ask,
  can,
  run,
}: {
  h: Host;
  configure: (service: string) => void;
  items: Instance[];
  loadingError: string;
  adopt: Context["adopt"];
  runTask: Context["runTask"];
  ask: (s: string) => Promise<boolean>;
  can: (p: string) => boolean;
  run: Run;
}) {
  const actions = {
    start: txt("启动", "Start"),
    stop: txt("停止", "Stop"),
    restart: txt("重启", "Restart"),
  };
  return (
    <>
      <div className="section-bar">
        <h2 className="section-title">{phrase("服务清单")}</h2>
        <span className="header-note">
          {Object.entries(h.engines)
            .map(
              ([k, v]) => engineName(k) + " · " + serviceState(String(v)).text,
            )
            .join("　")}
        </span>
      </div>
      {loadingError ? (
        <p role="alert">{loadingError}</p>
      ) : !items.length ? (
        <div className="panel">
          {phrase("尚无服务记录。可执行服务发现，检查本地可用的运行环境。")}
        </div>
      ) : (
        <div className="table-card">
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  {[
                    phrase("服务"),
                    txt("运行环境", "Runtime"),
                    phrase("版本"),
                    phrase("状态"),
                    txt("管理模式", "Management"),
                    phrase("操作"),
                  ].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id}>
                    <td className="mono">{i.id}</td>
                    <td>{engineName(i.info.runtime ?? "—")}</td>
                    <td>{i.info.version ?? "—"}</td>
                    <td>
                      <Reading
                        value={serviceState(i.info.status || "unknown")}
                      />{" "}
                      {i.info.blocked && blockReason(i.info.blocked)}
                    </td>
                    <td>{i.adopted ? phrase("已接管") : phrase("只读")}</td>
                    <td>
                      <div className="flex flex-wrap gap-1">
                        {!can("adopt") &&
                          (!i.adopted || (!can("logs") && !can("control"))) && (
                            <span className="header-note">
                              {txt("仅查看", "View only")}
                            </span>
                          )}
                        {i.adopted && can("logs") && (
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => run(() => runTask("logs", i.id))}
                          >
                            {txt("日志", "Logs")}
                          </button>
                        )}
                        {i.adopted && (can("read") || can("write")) && (
                          <button
                            className="btn btn-secondary btn-sm"
                            onClick={() => configure(i.id)}
                          >
                            {txt("配置文件", "Files")}
                          </button>
                        )}
                        {(can("adopt") || (i.adopted && can("control"))) && (
                          <More title={i.id}>
                            {can("adopt") && (
                              <button
                                className="btn btn-sm btn-secondary"
                                onClick={() => run(() => adopt(i))}
                              >
                                {i.adopted
                                  ? phrase("解除管理")
                                  : phrase("预览接管")}
                              </button>
                            )}
                            {i.adopted &&
                              Object.entries(actions).map(
                                ([op, n]) =>
                                  can("control") && (
                                    <button
                                      key={op}
                                      className="btn btn-ghost btn-sm"
                                      onClick={async () => {
                                        if (
                                          await ask(
                                            n +
                                              " · " +
                                              h.id +
                                              " / " +
                                              i.id +
                                              " ?",
                                          )
                                        )
                                          run(() => runTask(op, i.id));
                                      }}
                                    >
                                      {n}
                                    </button>
                                  ),
                              )}
                          </More>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
