import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { MonitorSmartphone } from "lucide-react";
import { useI18n } from "../i18n";
import { usePortal } from "../ui/session";
import { Password } from "../ui/Password";
import { change, message, useData, type Profile } from "../hooks/useData";
import type { Session, Event } from "../client/types";
import { Problem, Loading } from "../ui/Boundary";
import Factor from "./Factor";
function Credentials({ p }: { p: Profile }) {
  const { session } = usePortal(),
    { t } = useI18n(),
    nav = useNavigate();
  const [error, set] = useState(""),
    [pending, wait] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    wait(true);
    set("");
    try {
      await change(
        "/me/password",
        Object.fromEntries(new FormData(e.currentTarget)),
      );
      session(null);
      nav("/auth", { replace: true });
    } catch (e) {
      set(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <form className="panel form" onSubmit={submit}>
      <h2>{t("password")}</h2>
      <p>{t("relogin")}</p>
      <Password label={t("current")} />
      <Password fresh name="next" label={t("new")} />
      {p.enrolled && (
        <label>
          {t("otp")}
          <input required name="otp" autoComplete="one-time-code" />
        </label>
      )}
      {error && <p role="alert">{t(error)}</p>}
      <button className="secondary" disabled={pending}>
        {t("password")}
      </button>
    </form>
  );
}
export default function Security({ profile: p }: { profile: Profile }) {
  const { t, lang } = useI18n();
  const [version, bump] = useState(0),
    [target, choose] = useState(""),
    [error, fail] = useState(""),
    [pending, wait] = useState(false);
  const devices = useData<Session[]>("/me/sessions", version),
    log = useData<Event[]>("/me/security", version);
  const options: Intl.DateTimeFormatOptions = {
    dateStyle: "medium",
    timeStyle: "medium",
  };
  let date: Intl.DateTimeFormat;
  try {
    date = new Intl.DateTimeFormat(lang, { ...options, timeZone: p.timezone });
  } catch {
    date = new Intl.DateTimeFormat(lang, { ...options, timeZone: "UTC" });
  }
  const update = () => bump((v) => v + 1);
  const remove = async () => {
    wait(true);
    fail("");
    try {
      await change(
        "/me/sessions/" +
          (target === "others" ? "revoke-others" : target + "/revoke"),
      );
      choose("");
      update();
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  };
  return (
    <>
      <div className="security">
        <Credentials p={p} />
        <Factor profile={p} update={update} />
      </div>
      <article className="panel">
        <header>
          <h2>{t("devices")}</h2>
          {devices.data && devices.data.length > 1 && (
            <button className="link" onClick={() => choose("others")}>
              {t("others")}
            </button>
          )}
        </header>
        {devices.error ? (
          <Problem code={devices.error} />
        ) : !devices.data ? (
          <Loading />
        ) : (
          devices.data.map((s) => (
            <div className="device" key={s.id}>
              <MonitorSmartphone />
              <div>
                <strong>{s.device}</strong>
                <small>{date.format(new Date(s.seen))}</small>
              </div>
              {s.current ? (
                <span className="pill">{t("here")}</span>
              ) : (
                <button className="secondary" onClick={() => choose(s.id)}>
                  {t("revoke")}
                </button>
              )}
            </div>
          ))
        )}
        {target && (
          <div
            className="confirmation"
            role="alertdialog"
            aria-label={t("sure")}
          >
            <p>{t("sure")}</p>
            <button className="secondary" onClick={() => choose("")}>
              {t("cancel")}
            </button>
            <button
              autoFocus
              className="primary"
              onClick={remove}
              disabled={pending}
            >
              {t(target === "others" ? "others" : "revoke")}
            </button>
          </div>
        )}
        {error && <p role="alert">{t(error)}</p>}
      </article>
      <article className="panel">
        <h2>{t("logs")}</h2>
        {log.error ? (
          <Problem code={log.error} />
        ) : !log.data ? (
          <Loading />
        ) : (
          log.data.map((e, index) => (
            <div className="event" key={index}>
              <span>
                {t(
                  e.action === "password"
                    ? "changed"
                    : e.action === "revoke"
                      ? "revoked"
                      : e.action === "failed"
                        ? "event_failed"
                        : e.action,
                )}
              </span>
              <time dateTime={e.at}>{date.format(new Date(e.at))}</time>
            </div>
          ))
        )}
      </article>
    </>
  );
}
