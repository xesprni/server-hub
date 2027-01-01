import { useState } from "react";
import { txt } from "../locale";
import { useAccess } from "../shell/Access";
import { nav } from "../navigation";
import { permissionName } from "../presentation/operations";

const permissions =
  "admin monitor probe rules hosts diagnose discover adopt control read write logs upgrade deploy approve exception register policy nodes subscriptions traffic rotate reset routing routing-read routing-sources audit".split(
    " ",
  );
export function Choices({
  name,
  values,
  label,
  caps,
}: {
  name: string;
  values: string[];
  label: string;
  caps?: string[];
}) {
  const { me } = useAccess();
  const commerce = me?.commerce;
  const menus = name === "menus";
  const options = menus
    ? [
        ...nav.map(([k]) => String(k)).filter((k) => !k.includes("/")),
        ...(commerce
          ? ["commerce.products", "commerce.customers", "commerce.channels"]
          : []),
      ]
    : (caps ?? [
        ...permissions,
        ...(commerce
          ? [
              "commerce.brand.read",
              "commerce.brand.write",
              "commerce.brand.publish",
              "commerce.products.read",
              "commerce.products.write",
              "commerce.products.publish",
              "commerce.pricing.write",
              "commerce.customers.services.read",
              "commerce.customers.pause",
              "commerce.customers.restore",
              "commerce.customers.notify",
              "commerce.products.notices.read",
              "commerce.products.announce",
              "commerce.products.broadcast",
              "commerce.products.withdraw",
              "commerce.customers.read",
              "commerce.customers.pii",
              "commerce.customers.restrict",
              "commerce.customers.review",
              "commerce.sessions.revoke",
              "commerce.orders.read",
              "commerce.orders.retry",
              "commerce.orders.refund",
              "commerce.orders.propose",
              "commerce.orders.approve",
              "commerce.orders.reject",
              "commerce.wise.read",
              "commerce.wise.propose",
              "commerce.wise.approve",
              "commerce.wise.reject",
              "commerce.wallet.adjust",
              "commerce.channels.read",
              "commerce.channels.write",
              "commerce.global",
            ]
          : []),
      ]);
  const [selected, change] = useState(
    values.filter((k) => !caps || caps.includes(k)),
  );
  return (
    <fieldset className="directory">
      <legend>{label}</legend>
      {menus && (
        <p className="hint">
          {txt(
            "留空按权限显示。菜单键不能含斜线，routing 同时开放上游规则源。",
            "Empty uses permissions. Menu keys cannot contain slashes. Routing includes rule sources.",
          )}
        </p>
      )}
      <input type="hidden" name={name} value={selected.join(",")} />
      <div className="checks">
        {[...new Set([...options, ...selected])].map((k) => (
          <label key={k} title={k}>
            <input
              type="checkbox"
              checked={selected.includes(k)}
              onChange={(e) =>
                change(
                  e.target.checked
                    ? [...selected, k]
                    : selected.filter((s) => s !== k),
                )
              }
            />
            {menus
              ? (nav.find(([id]) => id === k)?.[1] ?? permissionName(k))
              : permissionName(k)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
