import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  MonitorSmartphone,
  ShieldCheck,
  History,
  ArrowLeft,
} from "lucide-react";
import { usePortal } from "../ui/session";
import { useI18n } from "../i18n";
import { change, message, type Profile } from "../hooks/useData";
import { Password } from "../ui/Password";
import "./auth.css";
export default function Auth() {
  const { site, session } = usePortal(),
    { lang, t } = useI18n();
  const location = useLocation(),
    navigate = useNavigate();
  const [email, address] = useState(""),
    [password, pass] = useState(""),
    [otp, factor] = useState(false);
  const [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [delay, setDelay] = useState(0),
    [note, setNote] = useState("");
  const mode = location.pathname.split("/")[2] || "login";
  const register = mode === "register",
    verify = mode === "verify",
    recover = mode === "recover",
    reset = mode === "reset",
    login = mode === "login";
  const next = new URLSearchParams(location.search).get("next");
  const target =
    next &&
    (["account", "services", "finance", "cart", "products"].includes(next) ||
      /^products\/[a-z][a-z0-9-]{1,63}\?months=(1|3|6|12)$/.test(next))
      ? "/" + next
      : "/account";
  useEffect(() => {
    if (delay) {
      const id = setTimeout(() => setDelay(delay - 1), 1000);
      return () => clearTimeout(id);
    }
  }, [delay]);
  useEffect(() => {
    fail("");
    factor(false);
    if (!verify) pass("");
    if (!login) setNote("");
  }, [mode]);
  async function send() {
    await change(
      reset || recover
        ? "/auth/recovery"
        : register
          ? "/auth/register"
          : "/auth/verifications",
      register ? { email, password, locale: lang } : { email },
    );
    setDelay(60);
    if (register || recover)
      navigate(register ? "/auth/verify" : "/auth/reset");
  }
  async function run(action: () => Promise<void>) {
    wait(true);
    fail("");
    setNote("");
    try {
      await action();
    } catch (e) {
      const code = message(e);
      if (code === "MFA_REQUIRED") factor(true);
      fail(code);
    } finally {
      wait(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = new FormData(e.currentTarget);
    void run(async () => {
      if (register || recover) return send();
      if (reset) {
        await change("/auth/recovery/confirm", {
          email,
          code: v.get("code"),
          next: v.get("next"),
        });
        setNote("success");
        navigate("/auth", { replace: true });
        return;
      }
      if (verify) {
        await change("/auth/verifications/confirm", {
          email,
          password,
          code: v.get("code"),
        });
      }
      try {
        const profile = await change<Profile>("/auth/login", {
          email,
          password,
          otp: v.get("otp") || "",
        });
        session(profile);
        navigate(target, { replace: true });
      } catch (e) {
        if (verify) {
          navigate("/auth", { replace: true });
          setNote("verified");
          return;
        }
        throw e;
      }
    });
  }
  return (
    <div className="auth frame">
      <section className="auth-art">
        <div className="rings">
          <i />
          <i />
          <i />
        </div>
        <h1>{site.slogan}</h1>
        <ul>
          {[ShieldCheck, MonitorSmartphone, History].map((Icon, i) => (
            <li key={i}>
              <Icon />
              {t(["security", "secure", "activity"][i])}
            </li>
          ))}
        </ul>
      </section>
      <section className="auth-side">
        <form className="panel form" onSubmit={submit} key={mode}>
          <h2>{t(mode + "Title")}</h2>
          <p>
            {verify && !email
              ? t("resume")
              : verify || reset
                ? t("sent", { email })
                : t(login ? "intro" : register ? "new" : "recoverText")}
          </p>
          <label>
            {t("email")}
            <input
              type="email"
              name="email"
              dir="ltr"
              autoComplete="email"
              value={email}
              required
              onChange={(e) => address(e.target.value)}
              maxLength={254}
            />
          </label>
          {!recover && (
            <Password
              label={t(reset ? "newPassword" : "password")}
              name={reset ? "next" : "password"}
              fresh={register || reset}
              value={password}
              update={pass}
            />
          )}
          {(verify || reset) && (
            <>
              <label>
                {t("code")}
                <input
                  name="code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{8}"
                  required
                  maxLength={8}
                />
              </label>
              <button
                type="button"
                className="link"
                onClick={() => run(send)}
                disabled={busy || !!delay || !email}
              >
                {delay ? t("countdown", { n: delay }) : t("resend")}
              </button>
            </>
          )}
          {otp && (
            <label>
              {t("otp")}
              <input
                autoComplete="one-time-code"
                name="otp"
                autoFocus
                dir="ltr"
                required
                maxLength={16}
              />
            </label>
          )}
          {login && (
            <div className="auth-links">
              <Link className="link" to="/auth/verify">
                {t("verifyTitle")}
              </Link>
              <Link className="link forgot" to="/auth/recover">
                {t("forgot")}
              </Link>
            </div>
          )}
          {error && <p role="alert">{t(error)}</p>}
          {note && <p role="status">{t(note)}</p>}
          <button type="submit" className="primary" disabled={busy}>
            {t(
              login
                ? "signin"
                : register || recover
                  ? "send"
                  : verify
                    ? "verify"
                    : "reset",
            )}
          </button>
          <Link className="link" to={login ? "/auth/register" : "/auth"}>
            {t(login ? "signup" : "signin")}
          </Link>
        </form>
        <Link to="/" className="back">
          <ArrowLeft className="forward" />
          {t("back")}
        </Link>
      </section>
    </div>
  );
}
