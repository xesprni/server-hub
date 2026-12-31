import { useI18n } from "../i18n";
import { dateTime, type Order } from "../hooks/shop";
import { Amount, Items, Tag } from "./Shared";
export function Invoice({ o }: { o: Order }) {
  const { t, lang } = useI18n();
  return (
    <>
      <div className="shop-row">
        <h3>{o.brand.receipt || o.brand.name}</h3>
        <Tag status={o.status} />
      </div>
      <small dir="ltr">{o.id}</small>
      <p>{dateTime(o.created_at, lang)}</p>
      <h2>{t("kind_" + o.kind)}</h2>
      <Items items={o.items} />
      <div className="shop-row due">
        <strong>{t("due")}</strong>
        <b>
          USD <Amount value={o.total} />
        </b>
      </div>
      {o.wallet !== "0" && (
        <div className="shop-row">
          <span>{t("walletUsed")}</span>
          <Amount value={o.wallet} />
        </div>
      )}
      {o.external !== "0" && (
        <div className="shop-row">
          <span>{t(o.channel)}</span>
          <Amount value={o.external} />
        </div>
      )}
      {o.refunded !== "0" && (
        <div className="shop-row">
          <span>{t("state_refunded")}</span>
          <Amount value={o.refunded} />
        </div>
      )}
      {o.reference && (
        <small>
          {t("reference")} · {o.reference}
        </small>
      )}
      {o.paid_at ? (
        <p>
          {t("paidOn")} · {dateTime(o.paid_at, lang)}
        </p>
      ) : (
        <small>
          {t("deadline")} · {dateTime(o.expires_at, lang)}
        </small>
      )}
      <small>{o.terms[o.locale] ?? o.terms.en}</small>
    </>
  );
}
