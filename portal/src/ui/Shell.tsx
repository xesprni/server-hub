import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  ShoppingBag,
  Globe2,
  ChevronDown,
  Moon,
  Sun,
  Check,
  Search,
  Bell,
  Menu,
  X,
  CircleUser,
  ArrowRight,
  Wallet,
  Layers,
  Inbox,
} from "lucide-react";
import { useI18n, languages, meta } from "../i18n";
import { usePortal } from "./session";
import { change, message } from "../hooks/useData";
export function Emblem() {
  const { site } = usePortal();
  return (
    <svg aria-hidden="true" className="emblem" viewBox="0 0 30 30">
      <path
        d={site.logo}
        stroke="currentColor"
        strokeLinejoin="round"
        strokeLinecap="round"
        strokeWidth="1.95"
        fill="none"
      />
    </svg>
  );
}
function Theme() {
  const { theme, toggle } = usePortal(),
    { t } = useI18n();
  return (
    <button className="icon" aria-label={t("theme")} onClick={toggle}>
      {theme === "dark" ? <Sun /> : <Moon />}
    </button>
  );
}
function Languages({ close }: { close: () => void }) {
  const { select } = usePortal(),
    { t, lang } = useI18n();
  const [q, search] = useState(""),
    [error, fail] = useState("");
  const filtered = languages.filter((l) =>
    [l.name, l.english, l.tag, ...l.aliases]
      .join(" ")
      .toLowerCase()
      .includes(q.trim().toLowerCase()),
  );
  return (
    <div className="languages">
      <label className="search">
        <Search />
        <input
          autoFocus
          type="search"
          aria-label={t("search")}
          value={q}
          placeholder={t("search")}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      {Array.from(new Set(filtered.map((l) => l.region)))
        .sort()
        .map((group) => (
          <section key={group}>
            <h3>{t(group)}</h3>
            {filtered
              .filter((l) => l.region === group)
              .map((l) => (
                <button
                  key={l.tag}
                  aria-pressed={l.tag === lang}
                  onClick={() =>
                    select(l.tag)
                      .then(close)
                      .catch((e) => fail(t(message(e))))
                  }
                >
                  <span>
                    <b lang={l.tag}>{l.name}</b>
                    {l.name !== l.english && <small>{l.english}</small>}
                  </span>
                  {l.dir === "rtl" && <small>RTL</small>}
                  {l.tag === lang && <Check />}
                </button>
              ))}
          </section>
        ))}
      {!filtered.length && <p>{t("none")}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="currency">
        <span>{t("currency")}</span>
        <b>USD</b>
      </div>
    </div>
  );
}
function Panel({
  children,
  title,
  close,
  drawer = false,
}: {
  children: ReactNode;
  title: string;
  close: () => void;
  drawer?: boolean;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className={drawer ? "sheet" : "popover"}
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
      aria-label={title}
    >
      <div className="dialog-inner">
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label={t("close")} onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
export function Sheet({ close }: { close: () => void }) {
  const { t } = useI18n();
  return (
    <Panel title={t("cart")} close={close} drawer>
      <Empty area="cart" done={close} />
    </Panel>
  );
}
export function Empty({ area, done }: { area: string; done?: () => void }) {
  const { profile } = usePortal(),
    { t } = useI18n();
  const Icon =
    area === "cart"
      ? ShoppingBag
      : area === "finance"
        ? Wallet
        : area === "messages"
          ? Inbox
          : area === "account"
            ? CircleUser
            : Layers;
  const guest = !profile && !["cart", "notFound"].includes(area);
  return (
    <section className="notice">
      <div className="symbol">
        <Icon />
      </div>
      <h1>{t(area === "cart" ? "cartEmpty" : area)}</h1>
      {area !== "notFound" && <p>{t(guest ? "signInText" : area + "Text")}</p>}
      <div className="buttons">
        {guest && (
          <Link
            className="primary"
            to={"/auth?next=" + (area === "messages" ? "account" : area)}
            onClick={done}
          >
            {t("signin")}
          </Link>
        )}
        <Link
          className={guest ? "secondary" : "primary"}
          to="/products"
          onClick={done}
        >
          {t("explore")}
          <ArrowRight className="forward" />
        </Link>
      </div>
    </section>
  );
}
const links = ["home", "products", "services", "finance", "account"];
function Navigation({ close }: { close: () => void }) {
  const { t } = useI18n();
  return (
    <nav>
      {links.map((k) => (
        <NavLink
          onClick={close}
          key={k}
          end={k === "home"}
          to={k === "home" ? "/" : "/" + k}
        >
          {t(k)}
        </NavLink>
      ))}
    </nav>
  );
}
export function Header({ standalone }: { standalone: boolean }) {
  const { profile, site, session, cart } = usePortal(),
    { t, lang } = useI18n();
  const [panel, open] = useState(""),
    [error, setError] = useState("");
  const navigate = useNavigate();
  const location = useLocation();
  const close = () => open("");
  useEffect(close, [location.pathname]);
  const logout = async () => {
    try {
      await change("/auth/logout");
      session(null);
      close();
      navigate("/");
    } catch (e) {
      setError(t(message(e)));
    }
  };
  const login = (
    <>
      <Link className="login" to="/auth">
        {t("signin")}
      </Link>
      <Link className="primary" to="/auth/register">
        {t("signup")}
      </Link>
    </>
  );
  return (
    <header className={"topbar" + (standalone ? " standalone" : "")}>
      <div className="bar frame">
        <Link className="wordmark" to="/">
          <Emblem />
          <span>{site.name}</span>
        </Link>
        {!standalone && <Navigation close={close} />}
        <div className="tools">
          {!standalone && (
            <>
              <button className="icon" aria-label={t("cart")} onClick={cart}>
                <ShoppingBag />
              </button>
              <button
                className="icon"
                aria-label={t("messages")}
                onClick={() => open("messages")}
              >
                <Bell />
              </button>
            </>
          )}
          <button
            className="lang-switch"
            aria-label={t("language")}
            onClick={() => open("language")}
          >
            <Globe2 />
            <span>{meta(lang)?.short ?? lang}</span>
            <ChevronDown />
          </button>
          <Theme />
          {!standalone && (
            <>
              <div className="identity">
                {profile ? (
                  <button className="avatar" onClick={() => open("account")}>
                    <b>
                      {(profile.nickname || profile.email)
                        .slice(0, 1)
                        .toUpperCase()}
                    </b>
                    <span>{profile.nickname || t("account")}</span>
                    <ChevronDown />
                  </button>
                ) : (
                  login
                )}
              </div>
              <button
                className="icon mobile"
                aria-label={t("menu")}
                onClick={() => open("menu")}
              >
                <Menu />
              </button>
            </>
          )}
        </div>
      </div>
      {panel && (
        <Panel title={t(panel)} close={close}>
          {panel === "language" ? (
            <Languages close={close} />
          ) : panel === "messages" ? (
            <div className="mini">
              <p>{t("messagesText")}</p>
              <Link to={profile ? "/account/messages" : "/auth"}>
                {t(profile ? "account" : "signin")}
              </Link>
            </div>
          ) : (
            <>
              {panel === "menu" ? (
                <>
                  <Navigation close={close} />
                  <div className="switch">
                    {t("theme")}
                    <Theme />
                  </div>
                </>
              ) : (
                <div className="mini">
                  <Link to="/account">{t("account")}</Link>
                  <Link to="/finance">{t("finance")}</Link>
                </div>
              )}
              <div className="buttons">
                {profile ? (
                  <button className="secondary" onClick={logout}>
                    {t("signout")}
                  </button>
                ) : (
                  login
                )}
              </div>
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </Panel>
      )}
    </header>
  );
}
