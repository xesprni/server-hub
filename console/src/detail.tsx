import type { Host as HostData, RecordItem } from "./models";
import { useDetail } from "./hooks/useDetail";
import { forms, type Form, type Run } from "./forms-model";
import { Button } from "./ui/button";
import { Fields } from "./ui/fields";
import { Host } from "./host";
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
  const { actions, events, capacity, save, subscription, decide } = useDetail(
    detail,
    current,
    can,
    actor,
  );
  return (
    <article>
      {page === "hosts" ? (
        <Host
          h={current as unknown as HostData}
          can={can}
          run={run}
          edit={edit}
        />
      ) : page === "monitor" ? (
        <>
          <Monitor host={detail} targets={current.rules?.probes || []} />
          <div className="actions">
            <Button variant="outline" onClick={() => run(events)}>
              告警事件
            </Button>
            <Button variant="outline" onClick={() => run(capacity)}>
              监控用量
            </Button>
            {can("rules") && (
              <Button
                onClick={() =>
                  edit({
                    title: "配置监控规则",
                    path: "/alert-rules",
                    values: {
                      idle: 60,
                      fast: 2,
                      offline: 180,
                      failures: 3,
                      recipient: "default",
                      priority: "warning",
                      targets: {},
                      probes: [],
                      resources: [],
                      channels: ["webhook", "smtp", "telegram"],
                      recovery: true,
                      muteUntil: 0,
                      ...current.rules,
                    },
                    send: (v) => save(detail, v),
                  })
                }
              >
                告警规则
              </Button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="actions">
            {page === "releases" ? (
              actions.map((action) => (
                <Button
                  key={action}
                  disabled={busy}
                  onClick={() =>
                    confirm("确认执行 " + action + "？") &&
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
                    onClick={() =>
                      confirm("旧链接会立即失效，确认换发？") &&
                      run(() => subscription(detail, "rotate-link"))
                    }
                  >
                    换发链接
                  </Button>
                )}
                {can("rotate") && (
                  <Button
                    variant="outline"
                    onClick={() =>
                      confirm("换发节点凭据后需要所有设备刷新，确认继续？") &&
                      run(() => subscription(detail, "rotate-credential"))
                    }
                  >
                    换发节点凭据
                  </Button>
                )}
                {can("reset") && (
                  <Button
                    variant="outline"
                    onClick={() =>
                      confirm("开始新计费周期？") &&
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
