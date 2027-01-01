import { Link } from "react-router-dom";
import { ArrowUpRight, Layers, Clock3 } from "lucide-react";
import { useData, type Offer } from "../hooks/useData";
import { title, dateTime, type Service } from "../hooks/shop";
import { useI18n } from "../i18n";
import { Amount } from "./Shared";
import "./services.css";

export const stages = {
  active: "active",
  soon: "statusSoon",
  over: "statusOver",
  expired: "state_expired",
  paused: "statusPaused",
  revoked: "statusRevoked",
};
function Renewal({ s }: { s: Service }) {
  const { t, lang } = useI18n();
  const { data: p, error } = useData<Offer>(
    "/products/" + s.offer.slug + "?lang=" + lang,
  );
  const price = p?.prices.find((i) => i.months === s.offer.months);
  if (error || (p && !price)) return <small>{t("unlisted")}</small>;
  if (!price || !p) return null;
  return (
    <Link
      className="secondary"
      id={"renew-" + s.id}
      data-renew
      to={"/checkout?slug=" + p.slug + "&sku=" + price.id + "&renew=" + s.id}
    >
      <span className="action-label">{t("renewNow")}</span>
      <span className="renew-cost">
        <Amount value={price.minor} />
        <ArrowUpRight className="forward" />
      </span>
    </Link>
  );
}

export function Meter({ s, detail = false }: { s: Service; detail?: boolean }) {
  const { t, lang } = useI18n(),
    quota = BigInt(s.quota),
    used = BigInt(s.used);
  const pct = quota ? Number((used * 10000n) / quota) / 100 : 0;
  const bytes = (n: bigint) => {
    const units = ["B", "kB", "MB", "GB", "TB", "PB", "EB"];
    let scale = 1n,
      i = 0;
    while (i < units.length - 1 && n >= scale * 1000n) {
      scale *= 1000n;
      i++;
    }
    return (
      new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(
        Number((n * 100n) / scale) / 100,
      ) +
      " " +
      units[i]
    );
  };
  const phase = pct >= 100 ? "red" : pct >= 80 ? "amber" : "blue";
  const days = Math.max(
    0,
    Math.ceil((Date.parse(s.expires_at) - Date.now()) / 86400000),
  );
  return (
    <article className="panel service" data-stage={s.status}>
      <div className="shop-row">
        <span className="mini">
          <Layers />
        </span>
        <span className="pill">{t(stages[s.status])}</span>
      </div>
      <div>
        <h2>{title(s.offer, lang)}</h2>
        <small>
          {s.offer.regions} · {t("month", { n: s.offer.months })} ·{" "}
          {t(s.route ? "smartMode" : "directMode")}
        </small>
      </div>
      <div className="measure">
        <small>{t("meter")}</small>
        <div>
          <bdi dir="ltr">
            {bytes(used)} / {quota ? bytes(quota) : t("unlimited")}
          </bdi>
          {!!quota && (
            <bdi dir="ltr">
              {new Intl.NumberFormat(lang, {
                style: "percent",
                maximumFractionDigits: 2,
              }).format(pct / 100)}
            </bdi>
          )}
        </div>
        <div
          data-fill={phase}
          role="progressbar"
          aria-label={t("meter")}
          aria-valuenow={quota ? Math.min(100, pct) : undefined}
        >
          <i style={{ inlineSize: Math.min(100, pct) + "%" }} />
        </div>
      </div>
      <div className="cycle">
        <div className="shop-row">
          <span>{t("deadline")}</span>
          <strong>{dateTime(s.expires_at, lang)}</strong>
        </div>
        <div className="shop-row">
          <span>{t("resetOn")}</span>
          <b>{s.reset_at ? dateTime(s.reset_at, lang) : t("never")}</b>
        </div>
        {days > 0 && s.active && (
          <small>
            <Clock3 /> {t("leftDays", { n: days })}
          </small>
        )}
      </div>
      {(!s.report_at || Date.now() - Date.parse(s.report_at) > 180000) && (
        <small>{t("delayed")}</small>
      )}
      {detail && ["expired", "soon", "over"].includes(s.status) && (
        <p>{t(s.status === "over" ? "overHelp" : "renewHelp")}</p>
      )}
      <div className="service-actions">
        {!detail && (
          <Link className="primary" data-manage to={"/services/" + s.id}>
            <span className="action-label">{t("connect")}</span>
            <ArrowUpRight className="forward" />
          </Link>
        )}
        {s.active && !s.locked && <Renewal s={s} />}
      </div>
      <Link className="link" to={"/finance?order=" + s.order_id}>
        {t("viewOrder")}
      </Link>
    </article>
  );
}
