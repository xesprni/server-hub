import { useState } from "react";
import { useI18n } from "../i18n";
import { clash } from "../hooks/imports";
const platforms = ["macOS", "iOS", "Windows", "Android", "Linux"];
export function Guide({ name, route }: { name: string; route: string }) {
  const { t } = useI18n(),
    [platform, select] = useState(platforms[0]);
  const mobile = platform === "iOS" || platform === "Android";
  const client =
    platform === "iOS"
      ? route === "mihomo"
        ? "Stash"
        : "Shadowrocket"
      : platform === "Android"
        ? route === "mihomo"
          ? "Clash Meta for Android"
          : "sing-box"
        : clash;
  return (
    <section className="panel setup-guide">
      <h2>{t("guideTitle")}</h2>
      <div className="segmented">
        {platforms.map((p) => (
          <button
            key={p}
            aria-pressed={p === platform}
            onClick={() => select(p)}
          >
            {p}
          </button>
        ))}
      </div>
      <ol>
        <li>{t("downloadApp", { client })}</li>
        <li>
          {route === "shadowrocket" && platform !== "iOS"
            ? t("directMode") + " · "
            : ""}
          {t("guideImport", { name })}
        </li>
        <li>{t(mobile ? "guideMobile" : "guideDesktop")}</li>
      </ol>
    </section>
  );
}
