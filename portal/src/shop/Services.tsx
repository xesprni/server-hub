import { whenVisible } from "../hooks/visible";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Layers, ArrowUpRight } from "lucide-react";
import { useData } from "../hooks/useData";
import { type Order } from "../hooks/shop";
import { useI18n } from "../i18n";
import { Loading, Problem } from "../ui/Boundary";
import { Meter, stages } from "./Meter";
import { useServices } from "../hooks/useServices";
import { Heading } from "./Shared";
export default function Services() {
  const { t } = useI18n(),
    [filter, select] = useState("all"),
    [tick, refresh] = useState(0);
  const { data: services, error, revision } = useServices(tick);
  const pending = useData<Order[]>("/orders?status=paid", tick);
  useEffect(() => {
    if (
      !error &&
      pending.data &&
      pending.revision === tick &&
      revision === tick
    )
      return whenVisible(
        () => refresh(tick + 1),
        pending.data.length ? 4000 : 30000,
      );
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
      {!!services.length && (
        <div className="segmented">
          {(["all", "active", "soon", "over", "expired"] as const).map((k) => (
            <button
              key={k}
              aria-pressed={filter === k}
              onClick={() => select(k)}
            >
              {t(k === "all" ? "all" : stages[k])}{" "}
              <b>
                {services.filter((x) => k === "all" || x.status === k).length}
              </b>
            </button>
          ))}
        </div>
      )}
      <div className="services-grid">
        {services
          .filter((x) => filter === "all" || x.status === filter)
          .map((s) => (
            <Meter s={s} key={s.id} />
          ))}
        {filter !== "all" && !services.some((x) => x.status === filter) && (
          <p>{t("emptyList")}</p>
        )}
      </div>
    </section>
  );
}
