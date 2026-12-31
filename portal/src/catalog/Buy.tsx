import { Link, useNavigate } from "react-router-dom";
import { ShoppingBag } from "lucide-react";
import { usePortal } from "../ui/session";
import { useI18n } from "../i18n";
import type { Offer, Price } from "../client/types";
import { useWrite } from "../hooks/shop";
export function Buy({
  p,
  price,
  detail = false,
}: {
  p: Offer;
  price: Price;
  detail?: boolean;
}) {
  const { t } = useI18n(),
    { profile, cart } = usePortal(),
    { busy, error, run } = useWrite(),
    navigate = useNavigate();
  const signIn =
    "/auth?next=" +
    encodeURIComponent("products/" + p.slug + "?months=" + price.months);
  const add = async () => {
    if (busy) return;
    if (!profile) {
      navigate(signIn);
      return;
    }
    if (await run("/cart/items", { sku_id: price.id, quantity: 1 })) cart();
  };
  return (
    <>
      <div className="buy-row">
        <button
          className="secondary"
          data-add={p.slug}
          aria-disabled={busy}
          onClick={add}
        >
          <ShoppingBag />
          {t("addBag")}
        </button>
        <Link
          className={detail ? "primary" : "link"}
          data-buy={p.slug}
          to={
            profile ? "/checkout?slug=" + p.slug + "&sku=" + price.id : signIn
          }
        >
          {t("buyNow")}
        </Link>
      </div>
      {error && <span role="alert">{t(error)}</span>}
    </>
  );
}
