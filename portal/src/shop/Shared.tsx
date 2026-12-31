import { useState, type ReactNode } from "react";
import { Check, Copy, ChevronLeft, ChevronRight } from "lucide-react";
import { useI18n, money } from "../i18n";
import { title, type Line } from "../hooks/shop";
import "./shop.css";
import "./billing.css";
export function Amount({ value }: { value: string }) {
  return (
    <bdi dir="ltr" className="usd">
      {money(value, useI18n().lang)}
    </bdi>
  );
}
export function Heading({
  title,
  action,
}: {
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="shop-head">
      <h1>{title}</h1>
      {action}
    </div>
  );
}
export function Items({ items }: { items: Line[] }) {
  const { t, lang } = useI18n();
  return (
    <>
      {items.map(({ offer, quantity }) => (
        <div className="shop-row" key={offer.sku_id}>
          <div>
            <strong>{title(offer, lang)}</strong>
            <small>
              {t("month", { n: offer.months })} · {offer.quota_gb} GB ×{" "}
              {quantity}
            </small>
          </div>
          <Amount value={String(BigInt(offer.minor) * BigInt(quantity))} />
        </div>
      ))}
    </>
  );
}
export function CopyValue({ value }: { value: string }) {
  const [state, set] = useState(""),
    { t } = useI18n();
  return (
    <div className="copy-field">
      <bdi dir="ltr">{value}</bdi>
      <button
        aria-label={t("copy")}
        className="icon"
        onClick={() =>
          navigator.clipboard
            .writeText(value)
            .then(() => set("copied"))
            .catch(() => set("manualCopy"))
        }
      >
        {state === "copied" ? <Check /> : <Copy />}
      </button>
      {state && <small role="status">{t(state)}</small>}
    </div>
  );
}
export function Pages({
  offset,
  count,
  page,
}: {
  offset: number;
  count: number;
  page: (n: number) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="buttons">
      {offset > 0 && (
        <button className="link" onClick={() => page(offset - 20)}>
          <ChevronLeft className="forward" />
          {t("previous")}
        </button>
      )}
      {count === 20 && (
        <button className="link" onClick={() => page(offset + 20)}>
          {t("nextPage")}
          <ChevronRight className="forward" />
        </button>
      )}
    </div>
  );
}
export function Tag({ status }: { status: string }) {
  const { t } = useI18n();
  return (
    <span className="pill" data-status={status}>
      {t("state_" + status)}
    </span>
  );
}
