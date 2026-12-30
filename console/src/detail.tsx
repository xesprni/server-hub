import { type Row, request } from "./api";
import { Button } from "./ui/button";
import { forms, type Form } from "./forms";
import { Host, type Run } from "./host";
import { Monitor } from "./monitor";
export function Detail({
  page,
  detail,
  current,
  busy,
  can,
  run,
  edit,
  path,
}: {
  page: string;
  detail: string;
  current: Row;
  busy: boolean;
  can: (p: string) => boolean;
  run: Run;
  edit: (f: Form) => void;
  path: string;
}) {
  return (
    <article>
      {page === "hosts" ? (
        <Host h={current} can={can} run={run} edit={edit} />
      ) : page === "monitor" ? (
        <>
          <Monitor host={detail} targets={current.rules.probes || []} />
          <div className="actions">
            <Button
              variant="outline"
              onClick={() => run(() => request("/incidents?host=" + detail))}
            >
              告警事件
            </Button>
            <Button
              variant="outline"
              onClick={() => run(() => request("/usage?host=" + detail))}
            >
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
                      channels: ["webhook", "smtp", "telegram"],
                      recovery: true,
                      muteUntil: 0,
                      ...current.rules,
                    },
                    send: (v) =>
                      request(
                        "/alert-rules",
                        { host: detail, rules: v },
                        "PUT",
                      ),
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
              (current.state === "pending"
                ? [
                    "approve",
                    "reject",
                    ...(current.plan.exception ? ["exception"] : []),
                  ]
                : ["paused", "blocked"].includes(current.state)
                  ? ["retry", "skip", "rollback", "abort"]
                  : []
              ).map((action) => (
                <Button
                  key={action}
                  disabled={busy}
                  onClick={() =>
                    confirm("确认执行 " + action + "？") &&
                    run(() =>
                      request("/releases/" + detail + "/decisions", {
                        action,
                      }),
                    )
                  }
                >
                  {
                    (
                      {
                        approve: "批准",
                        reject: "拒绝",
                        exception: "批准恢复例外",
                        retry: "重试",
                        skip: "跳过",
                        rollback: "回滚",
                        abort: "终止",
                      } as Row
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
                      run(() =>
                        request(path + "/" + detail + "/rotate-link", {}),
                      )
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
                      run(() =>
                        request(path + "/" + detail + "/rotate-credential", {}),
                      )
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
                      run(() => request(path + "/" + detail + "/reset", {}))
                    }
                  >
                    重置用量
                  </Button>
                )}
              </>
            )}
          </div>
          <pre>{JSON.stringify(current, null, 2)}</pre>
        </>
      )}
    </article>
  );
}
