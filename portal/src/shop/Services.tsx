import { whenVisible } from "../hooks/visible";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Layers, ArrowUpRight } from "lucide-react";
import { useData, type Offer } from "../hooks/useData";
import { title, dateTime, type Service, type Order } from "../hooks/shop";
import { useI18n } from "../i18n";
import { Loading, Problem } from "../ui/Boundary";
import { Amount, Heading, Pages } from "./Shared";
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
      data-renew
      to={"/checkout?slug=" + p.slug + "&sku=" + price.id + "&renew=" + s.id}
    >
      {t("renewNow")} · <Amount value={price.minor} />
      <ArrowUpRight />
    </Link>
  );
}
export default function Services() {
  const { t, lang } = useI18n(),
    [offset, page] = useState(0),
    [tick, refresh] = useState(0);
  const {
    data: services,
    error,
    revision,
  } = useData<Service[]>("/services?offset=" + offset, tick);
  const pending = useData<Order[]>("/orders?status=paid", tick);
  useEffect(() => {
    if (
      !error &&
      pending.data?.length &&
      pending.revision === tick &&
      revision === tick
    )
      return whenVisible(() => refresh(tick + 1), 4000);
  }, [pending.data, pending.revision, revision, error, tick]);
  if (error || pending.error)
    return (
      <Problem
        code={error ?? pending.error}
        retry={() => refresh((n) => n + 1)}
      />
    );
  if (!services || !pending.data) return <Loading />;
  return (
    <section className="frame page-space shop">
      <Heading
        title={t("services")}
        action={
          <Link className="link" to="/products">
            {t("more")}
            <ArrowUpRight />
          </Link>
        }
      />
      {pending.data.map((o) => (
        <Link key={o.id} to={"/payment/" + o.id} className="shop-row panel">
          <span>{t(o.job === "alert" ? "fulfillAlert" : "pay_paid")}</span>
          <span>{t("track")} ›</span>
        </Link>
      ))}
      {!services.length && (
        <div className="notice">
          <div className="symbol">
            <Layers />
          </div>
          <h2>{t("noService")}</h2>
          <Link className="primary" to="/products">
            {t("explore")}
          </Link>
        </div>
      )}
      <div className="services-grid">
        {services.map((s) => (
          <article className="panel service" key={s.id}>
            <div className="shop-row">
              <span className="mini">
                <Layers />
              </span>
              <span className="pill">
                {t(
                  !s.active
                    ? "inactive"
                    : Date.parse(s.expires_at) <= Date.now()
                      ? "state_expired"
                      : "active",
                )}
              </span>
            </div>
            <h2>{title(s.offer, lang)}</h2>
            <small>
              {s.offer.quota_gb} GB · {t("month", { n: s.offer.months })} ·{" "}
              {t(s.offer.routing ? "smartMode" : "directMode")}
            </small>
            <div className="shop-row">
              <span>{t("deadline")}</span>
              <strong>{dateTime(s.expires_at, lang)}</strong>
            </div>
            {s.active && <Renewal s={s} />}
            <Link className="link" to={"/finance?order=" + s.order_id}>
              {t("viewOrder")}
            </Link>
          </article>
        ))}
      </div>
      <Pages offset={offset} count={services.length} page={page} />
    </section>
  );
}
