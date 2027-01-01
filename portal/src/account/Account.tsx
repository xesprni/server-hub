import { page, Namespace } from "../ui/Boundary";
import { useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { BadgeCheck } from "lucide-react";
import { usePortal } from "../ui/session";
import { languages, useI18n } from "../i18n";
import { message, change, type Profile } from "../hooks/useData";
const Inbox = page("Inbox", () => import("./Inbox"));
import "./account.css";
import "../ui/fields.css";
const Security = page("Security", () => import("./Security"));
function Preferences({ p }: { p: Profile }) {
  const { session } = usePortal(),
    { t } = useI18n();
  const [state, show] = useState(""),
    [pending, wait] = useState(false);
  const zones = [
    ...new Set([
      "UTC",
      p.timezone,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...Intl.supportedValuesOf("timeZone"),
    ]),
  ];
  return (
    <form
      key={p.revision}
      className="panel form preferences"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        wait(true);
        show("");
        try {
          const next = await change<Profile>(
            "/me",
            {
              nickname: f.get("nickname"),
              timezone: f.get("timezone"),
              locale: f.get("locale"),
              revision: p.revision,
            },
            "PATCH",
          );
          session(next);
          show("saved");
        } catch (e) {
          show(message(e));
        } finally {
          wait(false);
        }
      }}
    >
      <h2>{t("profile")}</h2>
      <div className="verified">
        <span>{t("email")}</span>
        <bdi dir="ltr">{p.email}</bdi>
        <small>
          <BadgeCheck />
          {t("verified")}
        </small>
      </div>
      <label>
        {t("nickname")}
        <input name="nickname" maxLength={50} defaultValue={p.nickname} />
      </label>
      <label>
        {t("language")}
        <select key={p.locale} name="locale" defaultValue={p.locale}>
          {languages.map((l) => (
            <option key={l.tag} value={l.tag}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("timezone")}
        <select name="timezone" defaultValue={p.timezone}>
          {zones.map((zone) => (
            <option key={zone}>{zone}</option>
          ))}
        </select>
      </label>
      {state && <p role={state === "saved" ? "status" : "alert"}>{t(state)}</p>}
      <button disabled={pending} className="primary">
        {t("save")}
      </button>
    </form>
  );
}
export default function Account({ profile: p }: { profile: Profile }) {
  const { t } = useI18n(),
    { pathname: path, search } = useLocation();
  const inbox =
    path === "/account/messages" ||
    new URLSearchParams(search).get("tab") === "inbox";
  return (
    <div className="account frame">
      <header>
        <span>{(p.nickname || p.email).slice(0, 1).toUpperCase()}</span>
        <div>
          <h1>{p.nickname || t("account")}</h1>
          <bdi dir="ltr">{p.email}</bdi>
        </div>
      </header>
      <nav>
        {["profile", "security", "messages"].map((k) => (
          <NavLink
            key={k}
            end
            className={({ isActive }) =>
              (k === "messages" ? inbox : isActive && !inbox) ? "active" : ""
            }
            to={
              k === "profile"
                ? "/account"
                : k === "messages"
                  ? "/account?tab=inbox"
                  : "/account/" + k
            }
          >
            {t(k)}
          </NavLink>
        ))}
      </nav>
      {path === "/account/security" ? (
        <Security profile={p} />
      ) : inbox ? (
        <Namespace name="inbox">
          <Inbox />
        </Namespace>
      ) : (
        <Preferences p={p} />
      )}
    </div>
  );
}
