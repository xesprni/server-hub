import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ChevronDown,
  ShieldCheck,
  PanelsTopLeft,
  History,
  Radio,
  Waypoints,
  ScanHeart,
  MonitorSmartphone,
} from "lucide-react";
import { useI18n, money } from "../i18n";
import { usePortal } from "../ui/session";
import { Emblem } from "../ui/Shell";
import { useData, type Offer } from "../hooks/useData";
import { Problem, Loading } from "../ui/Boundary";
import { Network, hubs, coverage } from "./Network";
import "./home.css";
import "./chapters.css";
function Actions() {
  const { t } = useI18n();
  return (
    <div className="buttons">
      <Link className="primary" to="/products">
        {t("explore")}
      </Link>
      <Link className="secondary" to="/services">
        {t("enter")}
      </Link>
    </div>
  );
}
function Reveal({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current!;
    if (
      !("IntersectionObserver" in window) ||
      matchMedia("(prefers-reduced-motion:reduce)").matches
    )
      return;
    const observer = new IntersectionObserver(
      ([item]) => {
        if (item.isIntersecting) {
          el.classList.add("seen");
          observer.disconnect();
        }
      },
      { rootMargin: "0px 0px -30px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <section ref={ref} className={"chapter " + className}>
      {children}
    </section>
  );
}
function Stage({ rows }: { rows: Offer[] }) {
  const { t } = useI18n();
  const modes = new Set(rows.map((p) => p.routing)).size;
  const clients = new Set(
    rows.flatMap((p) =>
      p.clients
        .split(/[,，、·/]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ).size;
  return (
    <div className="stage glass">
      <Network />
      <div className="metrics">
        {[
          [t("hubs"), String(hubs.length)],
          [t("routes"), t("options", { n: modes })],
          [t("clients"), t("options", { n: clients })],
        ].map(([key, v]) => (
          <div key={key}>
            <span>{key}</span>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}
function Bento({ rows }: { rows: Offer[] }) {
  const { t } = useI18n(),
    [smart, set] = useState(true);
  const clients = Array.from(
    new Set(
      rows
        .filter((o) => o.routing === smart)
        .flatMap((p) =>
          p.clients
            .split(/[,，、·/]+/)
            .map((s) => s.trim())
            .filter(Boolean),
        ),
    ),
  );
  return (
    <Reveal>
      <h2>{t("beneath")}</h2>
      <div
        className="bento"
        onPointerMove={(e) => {
          const target = (e.target as HTMLElement).closest("article");
          if (!target || e.pointerType !== "mouse") return;
          const rect = target.getBoundingClientRect();
          target.style.setProperty("--mx", e.clientX - rect.x + "px");
          target.style.setProperty("--my", e.clientY - rect.y + "px");
        }}
      >
        <article className="glass">
          <Radio />
          <h3>{t("coverage")}</h3>
          <p>{t("coverageText")}</p>
          <div className="bars">
            {hubs.slice(0, 3).map((h) => {
              const n = coverage(rows, h.code);
              return (
                <div key={h.code}>
                  <bdi dir="ltr">{h.code}</bdi>
                  <meter min={0} max={rows.length || 1} value={n} />
                  <b>{n}</b>
                </div>
              );
            })}
          </div>
        </article>
        <article className="glass">
          <Waypoints />
          <h3>{t("routing")}</h3>
          <div className="picker">
            {[true, false].map((mode) => (
              <button
                key={String(mode)}
                aria-pressed={mode === smart}
                onClick={() => set(mode)}
              >
                {t(mode ? "smartMode" : "directMode")}
              </button>
            ))}
          </div>
          <p>{t(smart ? "routed" : "unrouted")}</p>
          <div className="tiles">
            {clients.slice(0, 4).map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
        </article>
        <article className="glass">
          <PanelsTopLeft />
          <h3>{t("payments")}</h3>
          <p>{t("payText")}</p>
          <div className="cards">
            {["Visa / Mastercard", "Crypto", "Wise"].map((c) => (
              <bdi key={c} dir="ltr">
                {c}
              </bdi>
            ))}
            <bdi>{t("balance")}</bdi>
          </div>
        </article>
        <article className="glass">
          <ShieldCheck />
          <h3>{t("privacy")}</h3>
          <p>{t("privacyText")}</p>
          <div className="vault">
            {[ScanHeart, MonitorSmartphone, History].map((Icon, i) => (
              <span key={i}>
                <Icon />
                {["TOTP", t("control"), t("events")][i]}
              </span>
            ))}
          </div>
        </article>
      </div>
    </Reveal>
  );
}
function Backbone({ rows }: { rows: Offer[] }) {
  const [selected, choose] = useState("HKG"),
    { t } = useI18n();
  return (
    <Reveal className="theatre">
      <h2>{t("world")}</h2>
      <p>{t("topology")}</p>
      <div className="hubs">
        {hubs.map((h) => (
          <button
            key={h.code}
            onClick={() => choose(h.code)}
            aria-pressed={selected === h.code}
          >
            {t(h.code)} <bdi dir="ltr">{h.code}</bdi>
          </button>
        ))}
      </div>
      <Network selected={selected} large />
      <div className="hub-description" aria-live="polite">
        <h3>
          {t("available", {
            city: t(selected),
            count: coverage(rows, selected),
          })}
        </h3>
        <p>{t(selected + "Text")}</p>
      </div>
    </Reveal>
  );
}
function Picks({ rows }: { rows: Offer[] }) {
  const { t, lang } = useI18n();
  const picks = [
    ...rows.filter((p) => p.featured),
    ...rows.filter((p) => !p.featured),
  ].slice(0, 3);
  return (
    <Reveal>
      <div className="spread">
        <h2>{t("picks")}</h2>
        <Link className="link" to="/products">
          {t("more")}
          <ArrowRight className="forward" />
        </Link>
      </div>
      <div className="trio">
        {picks.map((p) => (
          <Link className="panel" key={p.slug} to={"/products/" + p.slug}>
            <h3>{p.title}</h3>
            <p>{p.description}</p>
            <div className="spread">
              <strong>
                <bdi dir="ltr">{money(p.prices[0].minor, lang)} USD</bdi>
                <small> / {t("month", { n: p.prices[0].months })}</small>
              </strong>
              <ArrowRight className="forward" />
            </div>
          </Link>
        ))}
        {!rows.length && <p>{t("empty")}</p>}
      </div>
    </Reveal>
  );
}
export default function Home() {
  const { site } = usePortal(),
    { lang, t } = useI18n();
  const { data, error } = useData<Offer[]>("/products?lang=" + lang);
  return (
    <div className="home frame">
      <section className="hero">
        {data && (
          <span className="signal">
            <i />
            {t("live", { count: data.length })}
          </span>
        )}
        <h1 lang={site.resolved_locale}>{site.slogan}</h1>
        <p>{t("intro")}</p>
        <Actions />
        {error ? (
          <Problem code={error} />
        ) : data ? (
          <Stage rows={data} />
        ) : (
          <Loading />
        )}
        <a className="scroll" href="#experience">
          {t("scroll")}
          <ChevronDown />
        </a>
      </section>
      <div id="experience">
        <Bento rows={data ?? []} />
      </div>
      <Backbone rows={data ?? []} />
      <Reveal>
        <h2>{t("steps")}</h2>
        <div className="trio steps">
          {[1, 2, 3].map((n) => (
            <div key={n}>
              <span>{n}</span>
              <h3>{t("step" + n)}</h3>
              <p>{t("step" + n + "Text")}</p>
            </div>
          ))}
        </div>
      </Reveal>
      <Picks rows={data ?? []} />
      <Reveal className="finale">
        <Emblem />
        <h2>{t("finish")}</h2>
        <Actions />
      </Reveal>
    </div>
  );
}
