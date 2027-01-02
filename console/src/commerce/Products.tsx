import { useEffect, useState } from "react";
import { Plus, Package, Stamp, ChevronRight } from "lucide-react";
import { txt } from "../locale";
import { useAccess } from "../shell/Access";
import { Button } from "../ui/button";
import { Pill } from "../ui/status";
import { useList, dollars, type Shelf, type Item } from "./useCommerce";
import { Status } from "./Shared";
import { ProductDrawer } from "./ProductDrawer";
import { Notices } from "./Notices";
import { Branding } from "./Branding";
export default function Products({ refreshAt }: { refreshAt: number }) {
  const { can } = useAccess();
  const plans = can("commerce.products.read"),
    branding = can("commerce.brand.read");
  const canPublish =
    plans && can("commerce.global") && can("commerce.products.notices.read");
  const current = () => new URLSearchParams(location.search).get("tab");
  const [tab, set] = useState(current);
  useEffect(() => {
    const pop = () => set(current());
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  const selected =
    tab === "notices" && canPublish
      ? "notices"
      : (tab === "brand" || !plans) && branding
        ? "brand"
        : "plans";
  const choose = (next: string) => {
    if (next === selected) return;
    const url = new URL(location.href);
    url.searchParams.set("tab", next);
    history.pushState(history.state, "", url);
    set(next);
  };
  const notices = selected === "notices",
    brand = selected === "brand";
  const control = (value: string) => ({
    "aria-pressed": selected === value,
    variant: selected === value ? ("outline" as const) : ("ghost" as const),
    onClick: () => choose(value),
  });
  return (
    <section className="commerce">
      <nav className="context-tabs">
        {plans && (
          <Button {...control("plans")}>
            <Package />
            {txt("套餐货架", "Plans")}
          </Button>
        )}
        {branding && (
          <Button {...control("brand")}>
            <Stamp />
            {txt("站点品牌", "Branding")}
          </Button>
        )}
        {canPublish && (
          <Button data-announcements {...control("notices")}>
            {txt("站内公告", "Announcements")}
          </Button>
        )}
      </nav>
      {notices ? (
        <Notices refreshAt={refreshAt} />
      ) : brand ? (
        <Branding refreshAt={refreshAt} />
      ) : (
        <Catalog refreshAt={refreshAt} />
      )}
    </section>
  );
}
function Catalog({ refreshAt }: { refreshAt: number }) {
  const [revision, reload] = useState(0);
  const { data, error } = useList<Shelf>("products", refreshAt, revision);
  const [drawer, open] = useState<{ item?: Item }>();
  const [target, consume] = useState(() =>
    new URLSearchParams(location.search).get("product"),
  );
  useEffect(() => {
    if (!target || !data) return;
    const item = data.items.find((x) => x.id === target);
    if (item) open({ item });
    consume(null);
  }, [target, data]);
  const { can } = useAccess();
  if (!data) return <Status error={error} />;
  return (
    <>
      <div className="line">
        <h2>
          {txt("全部套餐", "All plans")} · {data.items.length}
        </h2>
        {can("commerce.products.write") && can("commerce.pricing.write") && (
          <Button onClick={() => open({})}>
            <Plus />
            {txt("新增套餐", "New plan")}
          </Button>
        )}
      </div>
      <div className="table-card">
        {!data.items.length && (
          <p className="commerce-empty">
            {txt(
              "尚无套餐。创建前请先配置节点组。",
              "No plans yet. Configure a node group first.",
            )}
          </p>
        )}
        {!!data.items.length && (
          <div className="commerce-head">
            <span>{txt("套餐与节点组", "Plan & group")}</span>
            <span>{txt("流量与设备", "Quota & devices")}</span>
            <span>{txt("周期总价", "Price by term")}</span>
            <span>{txt("发布状态", "Visibility")}</span>
          </div>
        )}
        {data.items.map((i) => (
          <button
            key={i.id}
            className="commerce-row"
            onClick={() => open({ item: i })}
          >
            <span>
              <strong>
                {i.product.translations[txt("zh-CN", "en")]?.title}
              </strong>
              <small>
                {i.product.slug} · {i.product.group_code}
              </small>
            </span>
            <span>
              {i.product.quota_gb} GB
              <small>
                {i.product.devices} {txt("台设备", "devices")}
              </small>
            </span>
            <span>
              {i.product.prices.map((p) => (
                <small key={p.months}>
                  {p.months} {txt("个月", "mo")} · USD {dollars(p.minor)}
                </small>
              ))}
            </span>
            <span className="commerce-plan-state">
              <Pill tone={i.listed ? "ok" : "missing"}>
                {i.listed ? txt("在售", "Live") : txt("未上架", "Unlisted")}
              </Pill>
              <ChevronRight aria-hidden="true" />
            </span>
          </button>
        ))}
      </div>
      {drawer && (
        <ProductDrawer
          item={drawer.item}
          shelf={data}
          close={() => open(undefined)}
          done={() => {
            open(undefined);
            reload((n) => n + 1);
          }}
        />
      )}
    </>
  );
}
