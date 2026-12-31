import { Link } from "react-router-dom";
import { useState } from "react";
import { Plus, Minus, Trash2, ArrowRight } from "lucide-react";
import { useData } from "../hooks/useData";
import { title, useWrite, type Basket } from "../hooks/shop";
import { useI18n } from "../i18n";
import { Empty } from "../ui/Empty";
import { Problem, Loading } from "../ui/Boundary";
import { Amount, Heading } from "./Shared";
export default function Cart({ close }: { close?: () => void }) {
  const { t, lang } = useI18n(),
    [version, refresh] = useState(0),
    { data, error } = useData<Basket>("/cart", version),
    write = useWrite();
  if (error) return <Problem code={error} retry={() => refresh(version + 1)} />;
  if (!data) return <Loading />;
  if (!data.items.length) return <Empty area="cart" done={close} />;
  async function update(path: string, n?: number) {
    if (
      await write.run(
        "/cart/" + path,
        n ? { quantity: n } : {},
        n ? "PATCH" : "POST",
      )
    )
      refresh(version + 1);
  }
  return (
    <section
      className={close ? "cart-body shop" : "cart-body shop frame page-space"}
    >
      {!close && <Heading title={t("cart")} />}
      <div className={close ? "" : "panel"}>
        {data.items.map(({ offer, quantity: n, sku_id: id }) => (
          <div className="cart-line" key={id}>
            <div className="shop-row">
              <div>
                <strong>{offer ? title(offer, lang) : t("unlisted")}</strong>
                <small>{offer && t("month", { n: offer.months })}</small>
              </div>
              {offer && (
                <Amount value={String(BigInt(n) * BigInt(offer.minor))} />
              )}
            </div>
            <div className="shop-row">
              <div className="stepper">
                <button
                  aria-label={t("fewer")}
                  className="icon"
                  disabled={write.busy || n === 1}
                  onClick={() => update("items/" + id, n - 1)}
                >
                  <Minus />
                </button>
                <output>{n}</output>
                <button
                  aria-label={t("moreUnits")}
                  className="icon"
                  disabled={!offer || write.busy}
                  onClick={() => update("items/" + id, n + 1)}
                >
                  <Plus />
                </button>
              </div>
              <button
                className="icon"
                aria-label={t("remove")}
                disabled={write.busy}
                onClick={() => update("items/" + id + "/remove")}
              >
                <Trash2 />
              </button>
            </div>
          </div>
        ))}
        <div className="shop-row">
          <button
            className="link"
            onClick={() => update("clear")}
            disabled={write.busy}
          >
            {t("clearBag")}
          </button>
          <b>
            USD <Amount value={data.total} />
          </b>
        </div>
        {write.error && <p role="alert">{t(write.error)}</p>}
        {data.items.every((i) => i.offer) && !write.busy && (
          <Link className="primary take" onClick={close} to="/checkout">
            {t("checkoutTitle")}
            <ArrowRight className="forward" />
          </Link>
        )}
      </div>
    </section>
  );
}
