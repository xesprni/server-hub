import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useState,
  useMemo,
  startTransition,
  useRef,
} from "react";
import { Routes, Route, useLocation } from "react-router-dom";
import {
  context,
  change,
  config,
  bindProfile,
  message,
  type Profile,
  type Site,
} from "./hooks/useData";
import { format, I18n, initial, locale, meta, usePack } from "./i18n";
import { Store } from "./ui/session";
import { Empty } from "./ui/Empty";
import { Header, Sheet, Emblem } from "./ui/Shell";
import { saveTheme, favicon } from "./ui/preferences";
import {
  page,
  Namespace,
  ChunkBoundary,
  Problem,
  Loading,
} from "./ui/Boundary";
import { routingCredits } from "../../shared/web/routingCredits";
import { Ambient } from "./ui/Ambient";
const credits = routingCredits(true, true);
const Checkout = page("Checkout", () => import("./shop/Checkout")),
  Finance = page("Finance", () => import("./shop/Finance")),
  Workspace = page("Workspace", () => import("./shop/Workspace")),
  Services = page("Services", () => import("./shop/Services")),
  Payment = page("Payment", () => import("./shop/Payment")),
  Cart = page("Cart", () => import("./shop/Cart"));
const Home = page("Home", () => import("./home/Home")),
  Catalog = page("Catalog", () => import("./catalog/Catalog")),
  Auth = page("Auth", () => import("./auth/Auth")),
  Account = page("Account", () => import("./account/Account"));
export default function App() {
  const path = useLocation().pathname;
  const [lang, language] = useState(initial),
    [theme, setTheme] = useState(document.documentElement.dataset.theme!);
  const [profile, set] = useState<Profile | null>(),
    [site, brand] = useState<Site>(),
    [contextError, contextFailure] = useState(""),
    [siteError, siteFailure] = useState(""),
    [retry, retryLoad] = useState(0),
    [bag, cart] = useState(false);
  const messages = usePack(lang, "common");
  const t = useMemo(() => format(lang, messages ?? {}), [lang, messages]);
  const revision = useRef(0);
  const session = (p: Profile | null) => {
    revision.current++;
    bindProfile(p?.id);
    contextFailure("");
    set(p);
    if (!p) cart(false);
    if (p && locale(p.locale)) startTransition(() => language(p.locale));
  };
  useEffect(() => {
    let alive = true;
    const sync = (passive = false) => {
      const n = revision.current;
      context(passive)
        .then((c) => {
          if (alive && n === revision.current) session(c.profile);
        })
        .catch((e) => {
          if (alive && e?.name !== "AbortError" && n === revision.current)
            contextFailure(message(e));
        });
    };
    const ended = () => {
      revision.current++;
      contextFailure("");
      bindProfile();
      set(null);
      cart(false);
    };
    const focus = () => {
      if (!document.hidden) sync(true);
    };
    const pageshow = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    sync();
    window.addEventListener("session-ended", ended);
    window.addEventListener("pageshow", pageshow);
    document.addEventListener("visibilitychange", focus);
    return () => {
      alive = false;
      window.removeEventListener("session-ended", ended);
      window.removeEventListener("pageshow", pageshow);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [retry]);
  useEffect(() => {
    const root = document.documentElement;
    root.lang = lang;
    root.dir = meta(lang)?.dir ?? "ltr";
    document.cookie =
      "portal_lang_" +
      location.port +
      "=" +
      lang +
      "; Max-Age=31536000; SameSite=Lax; Path=/" +
      (location.protocol === "https:" ? "; Secure" : "");
    let active = true;
    const update = () => {
      if (!document.hidden)
        config(lang)
          .then((s) => {
            if (active) {
              siteFailure("");
              brand(s);
              document.title = s.name + " · " + s.slogan;
            }
          })
          .catch((e) => {
            if (active && e?.name !== "AbortError") siteFailure(message(e));
          });
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", update);
    };
  }, [lang, retry]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (root.dataset.theme === theme) return;
    root.classList.add("changing-theme");
    root.dataset.theme = theme;
    // Flush both the root and descendant palette before restoring hover transitions.
    void root.offsetWidth;
    root.classList.remove("changing-theme");
  }, [theme]);
  useEffect(() => {
    saveTheme(theme);
    if (site) favicon(site.logo, theme);
  }, [theme, site]);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [path]);
  const select = async (tag: string) => {
    if (profile) {
      const p = await change<Profile>(
        "/me",
        {
          nickname: profile.nickname,
          locale: tag,
          timezone: profile.timezone,
          revision: profile.revision,
        },
        "PATCH",
      );
      session(p);
    }
    startTransition(() => language(tag));
  };
  const auth = path.startsWith("/auth");
  const error = siteError || contextError;
  if (!messages) return <Loading />;
  return (
    <I18n.Provider value={{ lang, t, messages }}>
      {error ? (
        <Problem code={error} retry={() => retryLoad((n) => n + 1)} />
      ) : !site || profile === undefined ? (
        <Loading />
      ) : (
        <Store.Provider
          value={{
            site,
            profile,
            theme,
            toggle: () => setTheme(theme === "light" ? "dark" : "light"),
            select,
            session,
            cart: () => cart(true),
          }}
        >
          <Ambient home={path === "/"} />
          <Header standalone={auth} />
          <main>
            <ChunkBoundary
              key={auth ? "auth" : path}
              fallback={(retry, kind) => (
                <Problem
                  retry={retry}
                  code={kind === "render" ? "renderError" : "failed"}
                />
              )}
            >
              <Suspense fallback={<Loading />}>
                <Routes>
                  <Route
                    path="/"
                    element={
                      <Namespace name="home">
                        <Home />
                      </Namespace>
                    }
                  />
                  {["/products", "/products/:slug"].map((url) => (
                    <Route
                      key={url}
                      path={url}
                      element={
                        <Namespace name="catalog">
                          <Catalog />
                        </Namespace>
                      }
                    />
                  ))}
                  <Route
                    path="/auth/*"
                    element={
                      <Namespace name="auth">
                        <Auth />
                      </Namespace>
                    }
                  />
                  <Route
                    path="/account/*"
                    element={
                      profile ? (
                        <Namespace name="account">
                          <Account key={profile.id} profile={profile} />
                        </Namespace>
                      ) : (
                        <Empty area="account" />
                      )
                    }
                  />
                  {Object.entries({
                    services: Services,
                    "services/:id": Workspace,
                    finance: Finance,
                    cart: Cart,
                    checkout: Checkout,
                    "payment/:id": Payment,
                  }).map(([key, View]) => (
                    <Route
                      key={key}
                      path={"/" + key}
                      element={
                        profile ? (
                          <Namespace name="shop">
                            <View key={profile.id} />
                          </Namespace>
                        ) : (
                          <Empty
                            area={
                              ["checkout", "payment/:id"].includes(key)
                                ? "finance"
                                : key === "services/:id"
                                  ? "services"
                                  : key
                            }
                          />
                        )
                      }
                    />
                  ))}
                  <Route path="*" element={<Empty area="notFound" />} />
                </Routes>
              </Suspense>
            </ChunkBoundary>
          </main>
          {!auth && (
            <>
              <section className="frame" aria-label={t("routingCredits")}>
                <small>
                  <a
                    className="net-notice"
                    href="/THIRD_PARTY_NOTICES.md"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("routingCredits")}
                  </a>
                </small>
                <div className="net-credits" lang="en" dir="ltr">
                  {credits.map((c) => (
                    <div key={c.name}>
                      <a
                        className="net-mark"
                        href={c.url}
                        rel="noreferrer"
                        target="_blank"
                      >
                        <img alt={c.name} src={c.image} />
                      </a>
                      <p className="net-credit">{c.credit}</p>
                      <details>
                        <summary>{c.label}</summary>
                        <p>{c.description}</p>
                        <a href={c.terms} rel="noreferrer" target="_blank">
                          {c.name} · Terms of use
                        </a>
                      </details>
                    </div>
                  ))}
                </div>
              </section>
              <footer className="frame">
                <Emblem />
                <span>
                  © {new Date().getFullYear()} {site.name}
                </span>
                <span>USD</span>
              </footer>
            </>
          )}
          {bag && (
            <Sheet close={() => cart(false)}>
              {profile ? (
                <ChunkBoundary fallback={(retry) => <Problem retry={retry} />}>
                  <Suspense fallback={<Loading />}>
                    <Namespace name="shop">
                      <Cart close={() => cart(false)} key={profile.id} />
                    </Namespace>
                  </Suspense>
                </ChunkBoundary>
              ) : null}
            </Sheet>
          )}
        </Store.Provider>
      )}
    </I18n.Provider>
  );
}
