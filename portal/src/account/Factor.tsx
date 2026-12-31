import { useState, type FormEvent } from "react";
import { QRCodeSVG } from "qrcode.react";
import { useI18n } from "../i18n";
import { usePortal } from "../ui/session";
import { Password } from "../ui/Password";
import { change, message, type Profile } from "../hooks/useData";
export default function Factor({
  profile: p,
  update,
}: {
  profile: Profile;
  update: () => void;
}) {
  const { t } = useI18n(),
    { site, session } = usePortal();
  const [seed, set] = useState(""),
    [codes, save] = useState<string[]>([]),
    [error, fail] = useState(""),
    [copied, copy] = useState(false),
    [pending, wait] = useState(false);
  const issuer = encodeURIComponent(site.name);
  const uri =
    "otpauth://totp/" +
    issuer +
    ":" +
    encodeURIComponent(p.email) +
    "?secret=" +
    seed +
    "&issuer=" +
    issuer;
  const action = seed ? "confirm" : p.enrolled ? "disable" : "enroll";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    fail("");
    wait(true);
    try {
      const result = await change<{ seed?: string; codes?: string[] }>(
        "/me/mfa/" + action,
        Object.fromEntries(new FormData(e.currentTarget)),
      );
      if (result.seed) {
        set(result.seed);
        copy(false);
      } else {
        set("");
        save(result.codes ?? []);
        session({ ...p, enrolled: !!result.codes });
      }
      update();
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <section className="panel form">
      <header>
        <h2>{t("factor")}</h2>
        <span className="pill">{t(p.enrolled ? "on" : "off")}</span>
      </header>
      {codes.length ? (
        <>
          <p>{t("recoveries")}</p>
          <div className="codes" dir="ltr">
            {codes.map((code) => (
              <code key={code}>{code}</code>
            ))}
          </div>
          <button className="primary" onClick={() => save([])}>
            {t("stored")}
          </button>
        </>
      ) : (
        <form key={action} className="form" onSubmit={submit}>
          {seed ? (
            <>
              <p>{t("scan")}</p>
              <QRCodeSVG value={uri} size={164} marginSize={4} className="qr" />
              <code dir="ltr" className="seed">
                {seed}
              </code>
              <button
                type="button"
                className="link"
                onClick={() =>
                  navigator.clipboard
                    .writeText(seed)
                    .then(() => copy(true))
                    .catch(() => fail("unknown"))
                }
              >
                {t(copied ? "copied" : "copy")}
              </button>
            </>
          ) : (
            <>
              <p>{t("tip")}</p>
              <Password label={t("current")} />
            </>
          )}
          {(seed || p.enrolled) && (
            <label>
              {t(seed ? "code" : "otp")}
              <input
                required
                name="otp"
                autoComplete="one-time-code"
                dir="ltr"
                maxLength={seed ? 6 : 16}
              />
            </label>
          )}
          {error && <p role="alert">{t(error)}</p>}
          <button className="primary" disabled={pending}>
            {t(seed ? "confirm" : p.enrolled ? "disable" : "enable")}
          </button>
          {seed && (
            <button
              type="button"
              className="link"
              onClick={() => {
                set("");
                fail("");
              }}
            >
              {t("cancel")}
            </button>
          )}
        </form>
      )}
    </section>
  );
}
