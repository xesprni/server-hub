import { Network } from "./network/Network";
import { validCustomer, validSubscription } from "./commerce/links";
import { useAccess } from "./shell/Access";
import { useList } from "./commerce/useCommerce";
import { ReleaseSnapshot } from "./operations/ReleaseSnapshot";
import { ReleaseActions } from "./operations/ReleaseActions";
import { phrase, txt } from "./locale";
import type { RecordItem } from "./models";
import { useDetail } from "./hooks/useDetail";
import { forms, type Form, type Run } from "./forms-model";
import { Button } from "./ui/button";
import { Fields } from "./ui/fields";

import { useConfirmation } from "./ui/confirmation";

function CustomerLink({ sub }: { sub: string }) {
  const { data } = useList<{ customer_id?: string }>("subscriptions/" + sub, 0);
  return validCustomer(data?.customer_id) ? (
    <a href={"/commerce/customers?customer=" + data.customer_id}>
      {txt("查看所属客户", "Open customer")} ↗
    </a>
  ) : null;
}
export function Detail({
  actor,
  canRoute,
  page,
  detail,
  current,
  busy,
  refresh,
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
  refresh: () => void;
  can: (p: string) => boolean;
  run: Run;
  edit: (f: Form) => void;
  path: string;
}) {
  const { canOpen, me } = useAccess();
  const { ask, dialog } = useConfirmation();
  const details = useDetail(detail, current, can, actor);
  const { subscription } = details;
  if (page === "subscriptions" && can("admin") && canOpen("nodes"))
    return (
      <Network
        page={page}
        detail={detail}
        refreshAt={Number(current.changed)}
      />
    );
  return (
    <article>
      {dialog}
      {page === "releases" ? (
        <ReleaseActions {...{ current, details, ask, busy, run, refresh }} />
      ) : (
        <>
          <div className="actions">
            {me?.commerce &&
              canOpen("commerce/customers") &&
              can("commerce.customers.read") &&
              can("commerce.customers.services.read") &&
              can("subscriptions") &&
              validSubscription(detail) && (
                <CustomerLink key={detail} sub={detail} />
              )}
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
          </div>
          {(can("rotate") || can("reset")) && (
            <details className="subscription-risk">
              <summary>
                {txt("凭据与计费操作", "Credential & billing actions")}
              </summary>
              <div className="actions">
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
              </div>
            </details>
          )}
        </>
      )}
      {page === "releases" ? (
        <ReleaseSnapshot release={current} />
      ) : (
        <Fields value={current} />
      )}
    </article>
  );
}
