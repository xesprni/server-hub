import { useState, useEffect } from "react";
import { formatBytes } from "../../../shared/web/bytes";
import { validSubscription } from "./links";
import { txt } from "../locale";
import { useAccess } from "../shell/Access";
import { Button } from "../ui/button";
import { read } from "../network/data";
import { Save, Status } from "./Shared";
import { useList, useWrite } from "./useCommerce";
type Plan = {
  id: string;
  subscription_id?: string;
  status: string;
  locked: boolean;
  offer: { slug: string };
  used: string;
  quota: string;
  access_version: number;
  expires_at: string;
};
const labels: Record<string, string> = {
  active: txt("使用中", "Active"),
  soon: txt("即将到期", "Expiring"),
  over: txt("已超额", "Over quota"),
  expired: txt("已过期", "Expired"),
  revoked: txt("已撤销", "Revoked"),
  paused: txt("已停用", "Paused"),
};
const bytes = (amount: string) =>
  formatBytes(BigInt(amount), txt("zh-CN", "en"));
export function CustomerServices({
  id,
  refreshAt,
  done,
}: {
  id: string;
  refreshAt: number;
  done: () => void;
}) {
  const { can, canOpen } = useAccess(),
    [active, select] = useState(""),
    save = useWrite(done);
  const { data, error } = useList<Plan[]>(
    "customers/" + id + "/services",
    refreshAt,
  );
  const [linked, bindings] = useState<{ id: number; name: string }[]>([]);
  const allowed = can("admin") && canOpen("subscriptions") && canOpen("nodes");
  useEffect(() => {
    if (!allowed) return;
    const c = new AbortController();
    read<{ id: number; name: string }[]>(
      "subscriptions?customer_id=" + encodeURIComponent(id),
      c.signal,
    )
      .then((rows) => {
        if (!c.signal.aborted) bindings(rows);
      })
      .catch(() => bindings([]));
    return () => c.abort();
  }, [allowed, id, refreshAt]);
  return (
    <section className="customer-services">
      <h3>{txt("客户服务", "Customer services")}</h3>
      {allowed &&
        linked.map((row) => (
          <a key={row.id} href={"/subscriptions/" + row.id}>
            {row.name} · {txt("订阅工作台", "Subscription")} ↗
          </a>
        ))}
      {!data ? (
        <Status error={error} />
      ) : (
        data.map((s) => {
          const suspended = s.status === "paused",
            action = suspended ? "restore" : "pause";
          const label = suspended
            ? txt("恢复服务", "Restore service")
            : txt("停用服务", "Pause service");
          return (
            <fieldset key={s.id} data-service={s.id}>
              <legend>
                {s.offer.slug} · {labels[s.status]}
              </legend>
              <small>
                <bdi dir="ltr">{s.id}</bdi>
              </small>
              <span title={s.used + " B"}>
                {bytes(s.used)} /{" "}
                {s.quota === "0" ? txt("不限量", "Unlimited") : bytes(s.quota)}{" "}
                · {new Date(s.expires_at).toLocaleDateString()}
              </span>
              <div className="actions">
                {canOpen("subscriptions") &&
                  can("subscriptions") &&
                  validSubscription(s.subscription_id) && (
                    <a href={"/subscriptions/" + s.subscription_id}>
                      {txt("订阅工作台", "Subscription")} #{s.subscription_id} ↗
                    </a>
                  )}
                {!s.locked &&
                  !["expired", "revoked"].includes(s.status) &&
                  can("commerce.customers." + action) && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        if (save.reset()) select(s.id);
                      }}
                    >
                      {label}
                    </Button>
                  )}
              </div>
              {active === s.id && (
                <form
                  key={action}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save.submit(
                      e.currentTarget,
                      "customers/" + id + "/" + action,
                      () => ({ expected: s.access_version, service_id: s.id }),
                    );
                  }}
                >
                  <Save
                    {...save}
                    danger={!suspended}
                    label={txt("确认", "Confirm") + " · " + label}
                  />
                </form>
              )}
            </fieldset>
          );
        })
      )}
      {data && !data.length && (
        <small>{txt("无可见服务", "No visible services")}</small>
      )}
    </section>
  );
}
