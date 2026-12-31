import type { Host as HostData, RecordItem } from "./models";
import { useDetail } from "./hooks/useDetail";
import { forms, type Form, type Run } from "./forms-model";
import { Button } from "./ui/button";
import { Fields } from "./ui/fields";
import { Host } from "./host";
import { useConfirmation } from "./ui/confirmation";
import { Monitor } from "./monitor";
export function Detail({
  actor,
  page,
  detail,
  current,
  busy,
  can,
  run,
  edit,
  path,
}: {
  actor: string;
  page: string;
  detail: string;
  current: RecordItem;
  busy: boolean;
  can: (p: string) => boolean;
  run: Run;
  edit: (f: Form) => void;
  path: string;
}) {
  const { ask, dialog } = useConfirmation();
  const {
    actions,
    events,
    capacity,
    editRules,
    editTraffic,
    ruleError,
    subscription,
    decide,
  } = useDetail(detail, current, can, actor);
  return (
    <article>
      {dialog}
      {page === "hosts" ? (
        <Host
          h={current as unknown as HostData}
          can={can}
          run={run}
          edit={edit}
        />
      ) : page === "monitor" ? (
        <>
          <div className="actions">
            {can("hosts") && (
              <Button asChild>
                <a href={"/hosts/" + detail}>进入主机运维</a>
              </Button>
            )}
            {can("rules") && (
              <Button variant="outline" onClick={() => editTraffic(edit)}>
                月流量设置
              </Button>
            )}
            {can("rules") && (
              <Button
                variant="outline"
                onClick={() => editRules(edit, "asset")}
              >
                地区与续费
              </Button>
            )}
            <Button variant="outline" onClick={() => run(events)}>
              告警事件
            </Button>
            <Button variant="outline" onClick={() => run(capacity)}>
              监控用量
            </Button>
            {can("rules") && (
              <Button onClick={() => editRules(edit)}>告警规则</Button>
            )}
            {ruleError && <p role="alert">{ruleError}</p>}
          </div>
          <Monitor host={current as import("./telemetry").Snapshot} />
        </>
      ) : (
        <>
          <div className="actions">
            {page === "releases" ? (
              actions.map((action) => (
                <Button
                  key={action}
                  disabled={busy}
                  onClick={async () =>
                    (await ask("确认执行 " + action + "？")) &&
                    run(() => decide(action))
                  }
                >
                  {
                    (
                      {
                        start: "执行已批准发布",
                        inspect: "核验实际版本",
                        approve: "批准",
                        reject: "拒绝",
                        exception: "批准恢复例外",
                        retry: "重试",
                        skip: "跳过",
                        rollback: "回滚",
                        abort: "终止",
                      } as Record<string, string>
                    )[action]
                  }
                </Button>
              ))
            ) : (
              <>
                <Button
                  onClick={() =>
                    edit({
                      title: "修改订阅",
                      method: "PATCH",
                      path: path + "/" + detail,
                      values: Object.fromEntries(
                        Object.keys({
                          ...forms.subscriptions.values,
                          enabled: true,
                        }).map((k) => [k, current[k]]),
                      ),
                    })
                  }
                >
                  修改订阅
                </Button>
                {can("rotate") && (
                  <Button
                    variant="outline"
                    onClick={async () =>
                      (await ask("旧链接会立即失效，确认换发？")) &&
                      run(() => subscription(detail, "rotate-link"))
                    }
                  >
                    换发链接
                  </Button>
                )}
                {can("rotate") && (
                  <Button
                    variant="outline"
                    onClick={async () =>
                      (await ask(
                        "换发节点凭据后需要所有设备刷新，确认继续？",
                      )) && run(() => subscription(detail, "rotate-credential"))
                    }
                  >
                    换发节点凭据
                  </Button>
                )}
                {can("reset") && (
                  <Button
                    variant="outline"
                    onClick={async () =>
                      (await ask("开始新计费周期？")) &&
                      run(() => subscription(detail, "reset"))
                    }
                  >
                    重置用量
                  </Button>
                )}
              </>
            )}
          </div>
          <Fields value={current} />
        </>
      )}
    </article>
  );
}
