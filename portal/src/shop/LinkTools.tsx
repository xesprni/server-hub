import { useEffect, useState, useRef } from "react";
import { Copy, Check, QrCode } from "lucide-react";
import { useI18n } from "../i18n";
import { imports, clash } from "../hooks/imports";
type Obtain = () => Promise<string | undefined>;
export function CopyLink({ obtain, busy }: { obtain: Obtain; busy?: boolean }) {
  const { t } = useI18n();
  const [url, keep] = useState("");
  const [state, set] = useState(""),
    timer = useRef(0);
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) {
        keep("");
        set("");
      }
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);
  async function copy() {
    clearTimeout(timer.current);
    const value = await obtain();
    if (!value) return;
    let delay = 2000;
    try {
      await navigator.clipboard.writeText(value);
      set("copied");
    } catch {
      delay = 15000;
      keep(value);
      set("manualCopy");
    }
    timer.current = window.setTimeout(() => {
      set("");
      keep("");
    }, delay);
  }
  return (
    <>
      <button className="secondary" data-copy disabled={busy} onClick={copy}>
        {state === "copied" ? <Check /> : <Copy />}
        {t(state === "copied" ? "copied" : "copy")}
      </button>
      {state === "manualCopy" && (
        <label>
          {t(state)}
          <input
            dir="ltr"
            autoComplete="off"
            readOnly
            value={url}
            ref={(el) => {
              el?.focus();
              el?.select();
            }}
          />
        </label>
      )}
    </>
  );
}

export function LinkTools({
  obtain,
  route,
  name,
  busy,
  qr,
  imported,
}: {
  obtain: Obtain;
  route: string;
  name: string;
  busy: boolean;
  qr: () => void;
  imported: () => void;
}) {
  const { t } = useI18n();
  const clients =
    route === "mihomo"
      ? [clash]
      : route === "shadowrocket"
        ? ["Shadowrocket"]
        : [clash, "Shadowrocket", "sing-box"];
  return (
    <>
      <div className="link-tools">
        <CopyLink obtain={obtain} busy={busy} />
        <button
          className="secondary"
          data-qr
          disabled={busy}
          onClick={async () => {
            if (await obtain()) qr();
          }}
        >
          <QrCode />
          {t("qr")}
        </button>
      </div>
      <h3>{t("importTitle")}</h3>
      <div className="link-tools">
        {clients.map((client) => (
          <button
            className="secondary"
            key={client}
            disabled={busy}
            data-import={client}
            onClick={async () => {
              const link = await obtain();
              if (!link) return;
              const scheme = imports(link, route, name).find(
                ([c]) => c === client,
              )?.[1];
              if (scheme) {
                imported();
                window.location.assign(scheme);
              }
            }}
          >
            {client}
          </button>
        ))}
      </div>
    </>
  );
}
