import { nav } from "../navigation";
import { txt } from "../locale";
import type { Account } from "../models";

type Key = (typeof nav)[number][0];
export type Tab = { key: Key; label: string; href: string };
const tab = (key: Key, label?: string, view?: string): Tab => ({
  key,
  label: label ?? nav.find(([id]) => id === key)![1],
  href: "/" + key + (view ? "?view=" + view : ""),
});
function entry(label: string, ...tabs: Tab[]) {
  return { label, tabs, Icon: nav.find(([id]) => id === tabs[0].key)![3] };
}
const domains = [
  {
    name: txt("可观测", "Observability"),
    entries: [
      entry(txt("监控总览", "Overview"), tab("monitor")),
      entry(
        txt("告警与事件", "Alerts & events"),
        tab("alerts", txt("规则策略", "Alert policies")),
        tab("notifications", txt("告警事件流", "Incident feed")),
        tab("notifications", txt("通知渠道", "Channels"), "channels"),
      ),
    ],
  },
  {
    name: txt("运维平台", "Operations"),
    core: true,
    entries: [
      entry(txt("主机与服务", "Hosts & services"), tab("hosts")),
      entry(txt("发布与审批", "Releases & approvals"), tab("releases")),
      entry(
        txt("制品与策略", "Artifacts & policies"),
        tab("artifacts"),
        tab("release-policies"),
      ),
      entry(
        txt("探针与凭据", "Agents & credentials"),
        tab("upgrades"),
        tab("machines"),
      ),
    ],
  },
  {
    name: txt("代理与分流", "Proxy & routing"),
    entries: [
      entry(txt("分流方案", "Routing plans"), tab("routing")),
      entry(
        txt("节点与订阅", "Nodes & subscriptions"),
        tab("nodes"),
        tab("subscriptions"),
      ),
      entry(txt("上游规则源", "Rule sources"), tab("routing/sources")),
    ],
  },
  {
    name: txt("治理与系统", "Governance & system"),
    entries: [
      entry(
        txt("费用与流量", "Costs & traffic"),
        tab("billing", txt("主机费用与续费", "Host costs")),
        tab("traffic", txt("订阅流量汇总", "Usage totals")),
        tab("traffic", txt("原始报告明细", "Raw reports"), "reports"),
        tab("quota-events"),
      ),
      entry(
        txt("审计与权限", "Audit & access"),
        tab("audit-events", txt("操作审计日志", "Audit log")),
        tab("roles"),
        tab("grants"),
        tab("display-grants"),
      ),
    ],
  },
  {
    name: txt("商业运营", "Commerce"),
    entries: [
      entry(txt("商品与套餐", "Products & plans"), tab("commerce/plans")),
      entry(txt("客户与订单", "Customers & orders"), tab("commerce/customers")),
      entry(txt("支付与通道", "Payments & channels"), tab("commerce/channels")),
    ],
  },
];

export function capability(me: Account | undefined, permission: string) {
  return (
    !!me &&
    (me.permissions.includes("admin") ||
      permission.split(" ").some((k) => me.permissions.includes(k)))
  );
}
export function canVisit(me: Account | undefined, key: string) {
  const item = nav.find(([id]) => id === key);
  if (!me || !item || !capability(me, item[2])) return false;
  if (key.startsWith("commerce/"))
    return (
      me.commerce === true &&
      (key !== "commerce/channels" || capability(me, "commerce.global")) &&
      !me.scope &&
      (!me.menus?.length ||
        me.menus.includes(
          key === "commerce/plans"
            ? "commerce.products"
            : key === "commerce/channels"
              ? "commerce.channels"
              : "commerce.customers",
        ))
    );
  if (key === "alerts" && !capability(me, "monitor")) return false;
  if (key === "display-grants" && me.display !== true) return false;
  if (me.scope && (key === "subscriptions" || key.startsWith("routing")))
    return false;
  return (
    !me.menus?.length ||
    me.menus.includes(key) ||
    (key === "routing/sources" && me.menus.includes("routing"))
  );
}
export function visibleDomains(canOpen: (key: string) => boolean) {
  return domains
    .map((d) => ({
      ...d,
      entries: d.entries
        .map((e) => ({ ...e, tabs: e.tabs.filter((t) => canOpen(t.key)) }))
        .filter((e) => e.tabs.length),
    }))
    .filter((d) => d.entries.length);
}
export function subview(page: string) {
  const view = new URLSearchParams(location.search).get("view");
  if (page === "notifications" && view === "channels") return "channels";
  if (page === "traffic" && view === "reports") return "reports";
  return "";
}
