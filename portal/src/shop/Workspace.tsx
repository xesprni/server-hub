import { useEffect, useState, useRef } from "react";
import { Link, useParams } from "react-router-dom";
import { ChevronLeft, Eye, EyeOff, ShieldAlert } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useData } from "../hooks/useData";
import { title, useWrite, type Service } from "../hooks/shop";
import { whenVisible } from "../hooks/visible";
import { useI18n } from "../i18n";
import { Panel } from "../ui/Shell";
import { Loading, Problem } from "../ui/Boundary";
import { Meter } from "./Meter";
import { LinkTools, CopyLink } from "./LinkTools";
import { Guide } from "./guide";
import { usePortal } from "../ui/session";

type Mode = "nodes" | "smart";
type Grant = { url: string; mode: Mode; version: number; synced: boolean };
type Command = "reveal" | "rotate" | "reset";
function Access({ s, refresh }: { s: Service; refresh: () => void }) {
  const { t, lang } = useI18n(),
    { site } = usePortal(),
    write = useWrite();
  const [mode, choose] = useState<Mode>(s.route ? "smart" : "nodes"),
    [grant, set] = useState<Grant>(),
    [open, dialog] = useState<"qr" | "rotate" | "reset">(),
    [checked, accept] = useState(false),
    [result, complete] = useState<Command>(),
    [tip, hint] = useState(false);
  const [shown, show] = useState(false);
  const epoch = useRef(0),
    latest = useRef(s.access_version);
  const version = Math.max(latest.current, s.access_version);
  useEffect(() => {
    const clear = () => {
      if (document.hidden) {
        epoch.current++;
        show(false);
        set(undefined);
        dialog(undefined);
        accept(false);
        complete(undefined);
      }
    };
    document.addEventListener("visibilitychange", clear);
    return () => {
      epoch.current++;
      document.removeEventListener("visibilitychange", clear);
    };
  }, []);
  const url =
    grant?.version === version && grant.mode === mode ? grant.url : "";
  const name = site.prefix + " · " + title(s.offer, lang);
  const close = () => {
    if (!write.busy) {
      dialog(undefined);
      complete(undefined);
      accept(false);
    }
  };
  const changeMode = (next: Mode) => {
    if (next !== mode) {
      show(false);
      choose(next);
      set(undefined);
      hint(false);
    }
  };
  const execute = async (op: Command) => {
    if (op !== "reveal" && !checked) return;
    const start = epoch.current;
    const next = await write.run<Grant>(
      "/services/" +
        s.id +
        "/" +
        (op === "reset" ? "credentials/reset" : "links/" + op),
      { mode, expected: version, confirm: op !== "reveal" },
    );
    if (start !== epoch.current || document.hidden) {
      refresh();
      return;
    }
    if (next) {
      latest.current = next.version;
      set(next);
      refresh();
      if (op !== "reveal") {
        show(false);
        complete(op);
        window.dispatchEvent(new Event("inbox-changed"));
      }
    } else refresh();
    return next?.url;
  };
  const key = (v: Command) =>
    v === "reset" ? "resetCredential" : "rotateLink";
  const synced = s.access_version === version ? s.synced : grant?.synced;
  const enabled = s.allowed && s.available && !s.locked && s.active;
  const warning = (v: Command) =>
    t(v === "reset" ? "resetImpact" : "rotateImpact");
  if (!enabled)
    return (
      <section className="panel">
        <p>{t("notReady")}</p>
      </section>
    );
  return (
    <>
      <section className="panel access">
        <h2>{t("subscription")}</h2>
        <div className="segmented">
          <button
            disabled={!s.route || write.busy}
            aria-pressed={mode === "smart"}
            onClick={() => changeMode("smart")}
          >
            {t("smartMode")} · {t("suggest")}
          </button>
          <button
            disabled={write.busy}
            aria-pressed={mode === "nodes"}
            onClick={() => changeMode("nodes")}
          >
            {t("directMode")}
          </button>
        </div>
        {!s.route && <small>{t("fallback")}</small>}
        {s.reset_at_request && (
          <p className="sync-state" role="status">
            {t(synced ? "syncDone" : "syncPending")}
          </p>
        )}
        <div className="protected-address">
          {shown && url ? (
            <bdi dir="ltr">{url}</bdi>
          ) : (
            <span>{t("hiddenLink")}</span>
          )}
          <button
            data-reveal
            className="icon"
            aria-label={t(shown && url ? "hideLink" : "showLink")}
            disabled={write.busy}
            onClick={async () => {
              if (shown && url) {
                set(undefined);
                show(false);
              } else if (url || (await execute("reveal"))) show(true);
            }}
          >
            {shown && url ? <EyeOff /> : <Eye />}
          </button>
        </div>
        <LinkTools
          key={mode + String(shown) + String(result)}
          name={name}
          route={mode === "smart" ? s.route : ""}
          busy={write.busy}
          obtain={async () => url || execute("reveal")}
          qr={() => dialog("qr")}
          imported={() => hint(true)}
        />
        {tip && <small role="status">{t("installTip")}</small>}
        {!open && write.error && <p role="alert">{t(write.error)}</p>}
      </section>
      <Guide name={name} route={mode === "smart" ? s.route : ""} />
      <section className="risk panel">
        <h2>
          <ShieldAlert />
          {t("accessSecurity")}
        </h2>
        {(["rotate", "reset"] as const).map((cmd) => (
          <div key={cmd}>
            <p>{warning(cmd)}</p>
            <button
              className="secondary"
              data-risk={cmd}
              disabled={write.busy}
              onClick={() => dialog(cmd)}
            >
              {t(key(cmd))}
            </button>
          </div>
        ))}
      </section>
      {open === "qr" && url && (
        <Panel title={t("qr")} close={close}>
          <QRCodeSVG
            className="access-code"
            value={url}
            bgColor="#fff"
            fgColor="#000"
            level="M"
            size={256}
            marginSize={4}
            title={t("qr")}
          />
        </Panel>
      )}
      {open && open !== "qr" && (
        <Panel title={t(key(open))} close={close}>
          <div className="confirm-access">
            {result && url ? (
              <>
                <p role="status">
                  {t(
                    result === "reset"
                      ? synced
                        ? "syncDone"
                        : "syncPending"
                      : "linkReady",
                  )}
                </p>
                <bdi dir="ltr">{url}</bdi>
                <CopyLink obtain={async () => url} />
              </>
            ) : (
              <>
                <p id="impact">{warning(open)}</p>
                <label>
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-describedby="impact"
                    onChange={(e) => accept(e.target.checked)}
                  />
                  {t("understood")}
                </label>
                <button
                  className="primary danger"
                  data-confirm
                  disabled={!checked || write.busy}
                  onClick={() => execute(open)}
                >
                  {t(write.busy ? "working" : key(open))}
                </button>
                {write.error && <p role="alert">{t(write.error)}</p>}
              </>
            )}
          </div>
        </Panel>
      )}
    </>
  );
}
export default function Workspace() {
  const { id } = useParams(),
    { t } = useI18n();
  const [tick, next] = useState(0),
    reload = () => next((n) => n + 1);
  const {
    data: s,
    error,
    revision,
  } = useData<Service>("/services/" + id + "/usage", tick);
  useEffect(() => {
    if (s && revision === tick && !error)
      return whenVisible(
        reload,
        s.reset_at_request && !s.synced ? 4000 : 30000,
      );
  }, [s, tick, revision, error]);
  return (
    <div className="frame shop workbench page-space">
      <Link className="link" to="/services">
        <ChevronLeft className="forward" />
        {t("services")}
      </Link>
      {error ? (
        <Problem code={error} retry={reload} />
      ) : !s ? (
        <Loading />
      ) : (
        <>
          <Meter s={s} detail />
          <Access key={s.id + s.route} s={s} refresh={reload} />
        </>
      )}
    </div>
  );
}
