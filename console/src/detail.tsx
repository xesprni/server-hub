import { operationName } from "./presentation/operations";
import { phrase, txt } from "./locale";
import type { RecordItem } from "./models";
import { useDetail } from "./hooks/useDetail";
import { forms, type Form, type Run } from "./forms-model";
import { Button } from "./ui/button";
import { Fields } from "./ui/fields";

import { useConfirmation } from "./ui/confirmation";

export function Detail({
  actor,
  canRoute,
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
  canRoute: boolean;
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
      <div className="actions">
        {page === "releases" ? (
          actions.map((action) => (
            <Button
              key={action}
              disabled={busy}
              onClick={async () =>
                (await ask(
                  phrase("确认执行 ") + operationName(action) + "？",
                )) && run(() => decide(action))
              }
            >
              {
                (
                  {
                    start: phrase("执行已批准发布"),
                    inspect: phrase("核验实际版本"),
                    approve: phrase("批准"),
                    reject: phrase("拒绝"),
                    exception: phrase("批准恢复例外"),
                    retry: phrase("重试"),
                    skip: phrase("跳过"),
                    rollback: phrase("回滚"),
                    abort: phrase("终止"),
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
                  title: phrase("修改订阅"),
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
              {phrase("修改订阅")}
            </Button>
            {canRoute && current.active === true && /^\d+$/.test(detail) && (
              <Button variant="outline" asChild>
                <a href={"/routing?subscription=" + detail}>
                  {txt("合并下发", "Combine with rules")}
                </a>
              </Button>
            )}
            {can("rotate") && (
              <Button
                variant="outline"
                onClick={async () =>
                  (await ask(phrase("旧链接会立即失效，确认换发？"))) &&
                  run(() => subscription(detail, "rotate-link"))
                }
              >
                {phrase("换发链接")}
              </Button>
            )}
            {can("rotate") && (
              <Button
                variant="outline"
                onClick={async () =>
                  (await ask(
                    phrase("换发节点凭据后需要所有设备刷新，确认继续？"),
                  )) && run(() => subscription(detail, "rotate-credential"))
                }
              >
                {phrase("换发节点凭据")}
              </Button>
            )}
            {can("reset") && (
              <Button
                variant="outline"
                onClick={async () =>
                  (await ask(phrase("开始新计费周期？"))) &&
                  run(() => subscription(detail, "reset"))
                }
              >
                {phrase("重置用量")}
              </Button>
            )}
          </>
        )}
      </div>
      <Fields value={current} />
    </article>
  );
}
