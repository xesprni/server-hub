import {
  lazy,
  Suspense,
  use,
  useEffect,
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
import { format, I18n, initial, locale, meta, pack } from "./i18n";
import { Store } from "./ui/session";
import { Header, Sheet, Emblem, Empty } from "./ui/Shell";
import { Namespace, ChunkBoundary, Problem, Loading } from "./ui/Boundary";
import { Ambient } from "./ui/Ambient";
const Home = lazy(() => import("./home/Home")),
  Catalog = lazy(() => import("./catalog/Catalog")),
  Auth = lazy(() => import("./auth/Auth")),
  Account = lazy(() => import("./account/Account"));
export default function App() {
  const path = useLocation().pathname;
  const [lang, language] = useState(initial),
    [theme, setTheme] = useState(document.documentElement.dataset.theme!);
  const [profile, set] = useState<Profile | null>(),
    [site, brand] = useState<Site>(),
    [error, fail] = useState(""),
    [bag, cart] = useState(path === "/cart");
  const messages = use(pack(lang, "common"));
  const t = useMemo(() => format(lang, messages), [lang, messages]);
  const revision = useRef(0);
  const session = (p: Profile | null) => {
    revision.current++;
    bindProfile(p?.id);
    set(p);
    if (p && locale(p.locale)) startTransition(() => language(p.locale));
  };
  useEffect(() => {
    const sync = () => {
      const n = revision.current;
      context()
        .then((c) => {
          if (n === revision.current) session(c.profile);
        })
        .catch((e) => {
          if (e?.name !== "AbortError" && n === revision.current)
            fail(message(e));
        });
    };
    const ended = () => {
      revision.current++;
      bindProfile();
      set(null);
    };
    const focus = () => {
      if (!document.hidden) sync();
    };
    const pageshow = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    sync();
    window.addEventListener("session-ended", ended);
    window.addEventListener("pageshow", pageshow);
    document.addEventListener("visibilitychange", focus);
    return () => {
      window.removeEventListener("session-ended", ended);
      window.removeEventListener("pageshow", pageshow);
      document.removeEventListener("visibilitychange", focus);
    };
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    root.lang = lang;
    root.dir = meta(lang).dir;
    document.cookie =
      "portal_lang_" +
      location.port +
      "=" +
      lang +
      "; Max-Age=31536000; SameSite=Lax; Path=/";
    let active = true;
    const update = () => {
      if (!document.hidden)
        config(lang)
          .then((s) => {
            if (active) {
              brand(s);
              document.title = s.name + " · " + s.slogan;
            }
          })
          .catch((e) => {
            if (active && e?.name !== "AbortError") fail(message(e));
          });
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", update);
    };
  }, [lang]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("portal-theme", theme);
    if (site) {
      const dark = theme === "dark";
      const mark =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30"><rect width="30" height="30" rx="8" fill="' +
        (dark ? "white" : "black") +
        '"/><path d="' +
        site.logo +
        '" fill="none" stroke="' +
        (dark ? "black" : "white") +
        '" stroke-width="2"/></svg>';
      (document.getElementById("favicon") as HTMLLinkElement).href =
        "data:image/svg+xml," + encodeURIComponent(mark);
    }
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
  return (
    <I18n.Provider value={{ lang, t, messages }}>
      {error ? (
        <Problem code={error} />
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
            <ChunkBoundary key={auth ? "auth" : path} fallback={<Problem />}>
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
                  {["services", "finance", "cart"].map((key) => (
                    <Route
                      key={key}
                      path={"/" + key}
                      element={<Empty area={key} />}
                    />
                  ))}
                  <Route path="*" element={<Empty area="notFound" />} />
                </Routes>
              </Suspense>
            </ChunkBoundary>
          </main>
          {!auth && (
            <footer className="frame">
              <Emblem />
              <span>
                © {new Date().getFullYear()} {site.name}
              </span>
              <span>USD</span>
            </footer>
          )}
          {bag && <Sheet close={() => cart(false)} />}
        </Store.Provider>
      )}
    </I18n.Provider>
  );
}
