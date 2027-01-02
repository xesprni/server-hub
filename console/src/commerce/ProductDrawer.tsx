import { RoutingLabel, RoutingField } from "./RoutingField";
import { useState } from "react";
import { txt } from "../locale";
import { useAccess } from "../shell/Access";
import { Button } from "../ui/button";
import { Drawer, Save } from "./Shared";
import {
  dollars,
  languages,
  mandatory,
  productForm,
  useWrite,
  type Item,
  type Shelf,
} from "./useCommerce";
export function ProductDrawer({
  item,
  shelf,
  close,
  done,
}: {
  item?: Item;
  shelf: Shelf;
  close: () => void;
  done: () => void;
}) {
  const { can } = useAccess();
  const p = item?.product;
  const [mode, set] = useState(item ? "view" : "edit"),
    [group, choose] = useState(p?.group_code ?? "");
  const write = useWrite(done);
  const route = "products" + (item ? "/" + item.id : "");
  const expected = item?.revision ?? 0;
  const publish = can("commerce.products.publish");
  const edit =
    can("commerce.products.write") &&
    can("commerce.pricing.write") &&
    (!item?.listed || publish);
  const label =
    mode === "remove"
      ? txt("确认删除", "Delete plan")
      : mode === "visibility"
        ? item?.listed
          ? txt("确认下架", "Unlist plan")
          : txt("确认上架", "Publish plan")
        : item?.listed
          ? txt("保存并发布", "Save and publish")
          : txt("保存套餐", "Save plan");
  return (
    <Drawer
      title={
        p?.translations[txt("zh-CN", "en")]?.title ||
        txt("新增套餐", "New plan")
      }
      close={close}
    >
      {item && !item.listed && !p?.routing_id && mode !== "remove" && (
        <p className="attention" role="status">
          {txt(
            "该套餐当前仅下发节点。分组迁移可能清除失效的分流绑定，重新上架前请确认分流方案。",
            "This offer currently delivers nodes only. A group move can clear an invalid binding. Review routing before publishing.",
          )}
        </p>
      )}
      {mode === "view" && item && p ? (
        <>
          <div className="actions">
            {edit && (
              <Button onClick={() => set("edit")}>
                {txt("编辑套餐", "Edit plan")}
              </Button>
            )}
            {publish && (
              <Button variant="outline" onClick={() => set("visibility")}>
                {item.listed ? txt("下架", "Unlist") : txt("上架", "Publish")}
              </Button>
            )}
            {!item.listed && edit && (
              <Button variant="ghost" onClick={() => set("remove")}>
                {txt("删除", "Delete")}
              </Button>
            )}
          </div>
          <h3>
            {p.slug} · #{expected}
          </h3>
          <p>
            {p.quota_gb} GB / {p.period_days} {txt("天", "days")} · {p.mbps}{" "}
            Mbps · {p.devices} {txt("台设备", "devices")}
          </p>
          <p>
            {p.group_code} · {p.regions} · {p.clients} ·{" "}
            <RoutingLabel item={item} shelf={shelf} />
          </p>
          {p.prices.map((r) => (
            <p key={r.months}>
              {r.months} {txt("个月", "mo")} · USD {dollars(r.minor)}
            </p>
          ))}
          {Object.entries(p.translations).map(([code, t]) => (
            <section key={code}>
              <h3>
                {code} · {t.title}
              </h3>
              <p>{t.description}</p>
            </section>
          ))}
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (mode === "edit")
              void write.submit(
                event.currentTarget,
                route,
                (v) => ({ product: productForm(v, p), expected }),
                item ? "PUT" : "POST",
              );
            else
              void write.submit(
                event.currentTarget,
                route + "/" + mode,
                () => ({ expected, listed: !item?.listed }),
              );
          }}
        >
          {mode === "edit" ? (
            <>
              <div className="form-grid-2">
                <label>
                  Slug
                  <input
                    required
                    name="slug"
                    maxLength={64}
                    pattern="[a-z][a-z0-9\-]{1,63}"
                    defaultValue={p?.slug}
                  />
                </label>
                <label>
                  {txt("展示顺序", "Sort order")}
                  <input
                    name="position"
                    max={2147483647}
                    type="number"
                    required
                    min={0}
                    defaultValue={p?.position ?? 0}
                  />
                </label>
                <label>
                  {txt("场景", "Scenario")}
                  <select name="scene" defaultValue={p?.scene}>
                    {Object.entries({
                      daily: txt("日常", "Everyday"),
                      direct: txt("低延迟", "Low latency"),
                      dev: txt("开发", "Development"),
                      team: txt("团队", "Teams"),
                    }).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="commerce-check">
                  <input
                    type="checkbox"
                    name="featured"
                    defaultChecked={p?.featured}
                  />
                  {txt("首页精选", "Feature on home")}
                </label>
              </div>
              {languages.map((tag) => (
                <fieldset key={tag}>
                  <legend>{tag}</legend>
                  <label>
                    {txt("名称", "Title")}
                    <input
                      name={tag + "-title"}
                      maxLength={64}
                      required={mandatory(tag)}
                      defaultValue={p?.translations[tag]?.title}
                    />
                  </label>
                  <label>
                    {txt("简介", "Description")}
                    <textarea
                      name={tag + "-description"}
                      maxLength={350}
                      required={mandatory(tag)}
                      defaultValue={p?.translations[tag]?.description}
                    />
                  </label>
                </fieldset>
              ))}
              <h3>
                {txt(
                  "周期总价 · 留空移除该周期",
                  "Term total · leave blank to remove",
                )}
              </h3>
              <div className="form-grid-2">
                {[1, 3, 6, 12].map((n) => {
                  const price = p?.prices.find((x) => x.months === n);
                  return (
                    <label key={n}>
                      {n} {txt("个月", "months")} · USD
                      <input
                        inputMode="decimal"
                        maxLength={12}
                        name={"usd" + n}
                        defaultValue={price ? dollars(price.minor) : ""}
                      />
                    </label>
                  );
                })}
              </div>
              <h3>{txt("规格与交付", "Specifications & delivery")}</h3>
              <div className="form-grid-2">
                {(
                  [
                    ["quota_gb", txt("流量 GB", "Quota GB")],
                    ["period_days", txt("重置天数", "Reset days")],
                    ["mbps", txt("带宽 Mbps", "Speed Mbps")],
                    ["devices", txt("设备数", "Devices")],
                  ] as const
                ).map(([k, v]) => (
                  <label key={k}>
                    {v}
                    <input
                      name={k}
                      type="number"
                      min={1}
                      max={
                        k === "period_days"
                          ? 365
                          : k === "devices"
                            ? 10000
                            : 1000000
                      }
                      required
                      defaultValue={p?.[k]}
                    />
                  </label>
                ))}
                <label>
                  {txt("覆盖区域", "Regions")}
                  <input
                    name="regions"
                    maxLength={128}
                    required
                    defaultValue={p?.regions}
                  />
                </label>
                <label>
                  {txt("客户端", "Clients")}
                  <input
                    name="clients"
                    maxLength={128}
                    required
                    defaultValue={p?.clients}
                  />
                </label>
                <label>
                  {txt("节点组", "Node group")}
                  <select
                    name="group"
                    value={group}
                    required
                    onChange={(e) => choose(e.target.value)}
                  >
                    <option value="">
                      {txt("选择节点组", "Select group")}
                    </option>
                    {shelf.groups.map((g) => (
                      <option key={g}>{g}</option>
                    ))}
                  </select>
                </label>
                <RoutingField
                  key={group}
                  item={item}
                  shelf={shelf}
                  group={group}
                />
              </div>
            </>
          ) : (
            <p>
              {label} · {p?.slug} · #{expected}
            </p>
          )}
          <Save
            label={label}
            {...write}
            danger={
              mode === "remove" || (mode === "visibility" && !!item?.listed)
            }
          />
        </form>
      )}
    </Drawer>
  );
}
