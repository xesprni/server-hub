import { Buy } from "./Buy";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Globe2,
} from "lucide-react";
import { useI18n, money, meta } from "../i18n";
import { useData, type Offer } from "../hooks/useData";
import type { Price } from "../client/types";
import { Problem, Loading } from "../ui/Boundary";
import "./catalog.css";
function Cost({ price, detail = false }: { price: Price; detail?: boolean }) {
  const { lang, t } = useI18n();
  const monthly = String(
    (BigInt(price.minor) + BigInt(Math.floor(price.months / 2))) /
      BigInt(price.months),
  );
  return (
    <div className="cost">
      <strong>
        <bdi dir="ltr">{money(detail ? price.minor : monthly, lang)}</bdi>
      </strong>
      <bdi dir="ltr">USD</bdi>
      <small>{detail ? t("total") : " / " + t("monthly")}</small>
      <p>
        {detail
          ? t("average")
          : t("month", { n: price.months }) + " · " + t("total")}{" "}
        <bdi dir="ltr">{money(detail ? monthly : price.minor, lang)} USD</bdi>
      </p>
    </div>
  );
}
function Specs({
  offer: p,
  labels = false,
}: {
  offer: Offer;
  labels?: boolean;
}) {
  const { t } = useI18n();
  return (
    <dl className={"specs" + (labels ? " labeled" : "")}>
      {Object.entries({
        quota: p.quota_gb + " GB · " + t("days", { n: p.period_days }),
        speed: p.mbps + " Mbps",
        devices: p.devices + "",
        regions: p.regions,
        clients: p.clients,
        routing: t(p.routing ? "smartMode" : "directMode"),
      }).map(([k, v]) => (
        <div key={k}>
          <dt>{labels ? t(k) : <Check />}</dt>
          <dd>
            {!labels && k === "devices" ? t("devices") + " · " : ""}
            {v}
          </dd>
        </div>
      ))}
    </dl>
  );
}
function Detail({ p }: { p: Offer }) {
  const [search, set] = useSearchParams();
  const { lang, t } = useI18n();
  const price =
    p.prices.find((s) => s.months === Number(search.get("months"))) ??
    p.prices[0];
  return (
    <div className="catalog frame">
      <Link className="link" to={"/products?months=" + price.months}>
        <ArrowLeft className="forward" />
        {t("products")}
      </Link>
      <div className="detail-grid">
        <section>
          <span className="pill">{t(p.scene)}</span>
          <h1 lang={p.resolved_locale}>{p.title}</h1>
          <p lang={p.resolved_locale}>{p.description}</p>
          {p.resolved_locale !== lang && (
            <small>
              {t("localized", {
                lang: meta(p.resolved_locale)?.name ?? p.resolved_locale,
              })}
            </small>
          )}
          <article className="panel">
            <Specs labels offer={p} />
          </article>
          <h3>{t(p.routing ? "smartMode" : "directMode")}</h3>
          <p>{t(p.routing ? "modeSmart" : "modeDirect")}</p>
        </section>
        <aside className="panel">
          <h2>{t("period")}</h2>
          {p.prices.map((s) => (
            <button
              className="term"
              aria-pressed={s === price}
              key={s.id}
              onClick={() =>
                set({ months: String(s.months) }, { replace: true })
              }
            >
              {t("month", { n: s.months })}
              <bdi dir="ltr">{money(s.minor, lang)} USD</bdi>
            </button>
          ))}
          <Cost detail price={price} />
          <Buy p={p} price={price} detail />
          <Link className="secondary" to="/products">
            {t("more")}
          </Link>
        </aside>
      </div>
    </div>
  );
}
function Card({ p, price }: { p: Offer; price: Price }) {
  const { t } = useI18n();
  return (
    <article className={"panel plan" + (p.featured ? " featured" : "")}>
      <header>
        <h2 lang={p.resolved_locale}>{p.title}</h2>
        {p.featured && <span className="pill">{t("featured")}</span>}
      </header>
      <p lang={p.resolved_locale}>{p.description}</p>
      <Cost price={price} />
      <Specs offer={p} />
      <Link
        className="primary"
        to={"/products/" + p.slug + "?months=" + price.months}
      >
        {t("choose")}
        <ArrowRight className="forward" />
      </Link>
      <Buy p={p} price={price} />
    </article>
  );
}
function Shelf({ rows }: { rows: Offer[] }) {
  const { t } = useI18n(),
    [search, set] = useSearchParams();
  const cycles = [
    ...new Set(rows.flatMap((p) => p.prices.map((s) => s.months))),
  ].sort((a, b) => a - b);
  const scenes = [...new Set(rows.map((p) => p.scene))];
  const month =
    cycles.find((n) => n === Number(search.get("months"))) ?? cycles[0];
  const scene = scenes.find((s) => s === search.get("scene")) ?? "all";
  const visible = rows.filter(
    (p) =>
      (scene === "all" || p.scene === scene) &&
      p.prices.some((s) => s.months === month),
  );
  const regions = Array.from(
    new Set(
      rows.flatMap((p) =>
        p.regions
          .split(/[,，、·/]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ),
  );
  return (
    <div className="catalog frame">
      <header className="store-hero">
        <div>
          <h1>{t("title")}</h1>
          <p>{t("intro")}</p>
        </div>
        {!!regions.length && (
          <section className="panel regions">
            <h3>
              <Globe2 />
              {t("network")}
            </h3>
            <div>
              {regions.map((region) => (
                <span key={region} dir="ltr">
                  {region}
                </span>
              ))}
            </div>
          </section>
        )}
      </header>
      {!rows.length ? (
        <section className="notice">{t("empty")}</section>
      ) : (
        <>
          <div className="filters">
            <div className="picker" role="group" aria-label={t("period")}>
              {cycles.map((n) => (
                <button
                  key={n}
                  aria-pressed={n === month}
                  onClick={() => set({ months: String(n), scene })}
                >
                  {t("month", { n })}
                </button>
              ))}
            </div>
            <div className="scenes" role="group" aria-label={t("scene")}>
              {["all", ...scenes].map((k) => (
                <button
                  key={k}
                  aria-pressed={k === scene}
                  onClick={() => set({ months: String(month), scene: k })}
                >
                  {t(k)}
                </button>
              ))}
            </div>
          </div>
          <div className="offers">
            {visible.map((p) => (
              <Card
                key={p.slug}
                p={p}
                price={p.prices.find((s) => s.months === month)!}
              />
            ))}
          </div>
          {!visible.length ? (
            <div className="notice">
              <p>{t("match")}</p>
              <button className="secondary" onClick={() => set({})}>
                {t("reset")}
              </button>
            </div>
          ) : (
            <details className="compare panel">
              <summary>
                {t("compare")}
                <ChevronDown />
              </summary>
              <div className="offers">
                {visible.map((p) => (
                  <section key={p.slug}>
                    <h3>{p.title}</h3>
                    <Specs offer={p} labels />
                  </section>
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}
export default function Catalog() {
  const { lang } = useI18n(),
    { slug } = useParams();
  const { data, error } = useData<Offer | Offer[]>(
    "/products" +
      (slug ? "/" + encodeURIComponent(slug) : "") +
      "?lang=" +
      lang,
  );
  return error ? (
    <Problem code={error} />
  ) : !data ? (
    <Loading />
  ) : Array.isArray(data) ? (
    <Shelf rows={data} />
  ) : (
    <Detail p={data} />
  );
}
