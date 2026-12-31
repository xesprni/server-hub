import { useState } from "react";
import { txt } from "../locale";
import type { Item, Shelf } from "./useCommerce";

function existing(item: Item | undefined, shelf: Shelf) {
  const id = item?.product.routing_id;
  return shelf.plans.find(
    (x) =>
      x.id === id &&
      x.group === item?.product.group_code &&
      x.revision === item.routing_revision,
  );
}
export function RoutingLabel({ item, shelf }: { item: Item; shelf: Shelf }) {
  const id = item.product.routing_id;
  if (id === null) return txt("仅节点", "Nodes only");
  return (
    existing(item, shelf)?.name ?? (
      <strong className="field-error">
        {txt(
          "原分流方案已失效或变更",
          "Original routing plan unavailable or changed",
        )}{" "}
        · #{id}
      </strong>
    )
  );
}
export function RoutingField({
  item,
  shelf,
  group,
}: {
  item?: Item;
  shelf: Shelf;
  group: string;
}) {
  const id = item?.product.routing_id;
  const options = shelf.plans.filter((x) => x.group === group);
  const bound = existing(item, shelf);
  const [selected, choose] = useState<string>();
  const initial =
    id == null ? "none" : bound?.group === group ? String(id) : "";
  const choice = selected ?? initial;
  const value =
    choice === "none" || options.some((x) => String(x.id) === choice)
      ? choice
      : "";
  return (
    <label>
      {txt("分流方案", "Routing plan")}
      <select
        name="plan"
        required
        value={value}
        onChange={(e) => choose(e.currentTarget.value)}
      >
        <option value="" disabled>
          {txt("请重新选择", "Select a replacement")}
        </option>
        <option value="none">
          {id == null
            ? txt("仅节点", "Nodes only")
            : txt("解除绑定，仅保留节点", "Unbind and keep nodes only")}
        </option>
        {options.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
      {id != null && initial === "" && (
        <span role="status" className="field-error">
          {txt(
            "原绑定不可用或已变更",
            "Original binding unavailable or changed",
          )}{" "}
          · #{id}。
          {txt(
            "请明确选择新方案或解除绑定。",
            "Select a replacement or explicitly unbind.",
          )}
        </span>
      )}
    </label>
  );
}
