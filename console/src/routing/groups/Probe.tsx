import { txt as t } from "../../locale";
import { Badge } from "../Common";
import type { Probe, Caps, GroupKind } from "./schema";

export function ProbeFields({
  value,
  kind,
  caps,
  defaults = {},
  change,
}: {
  value: Probe;
  kind?: GroupKind;
  caps: Caps;
  defaults?: Probe;
  change?: (v: Probe) => void;
}) {
  const manual = kind === "select";
  const seconds = caps.timeoutUnit === "s";
  const tolerance = (!kind || kind === "url-test") && !seconds;
  const fields: [
    Exclude<keyof Probe, "lazy" | "strategy">,
    string,
    string,
    number,
    number,
  ][] = [
    ["url", t("测速网址", "Probe URL"), "", 0, 0],
    ["intervalSeconds", t("检查间隔", "Interval"), "s", 30, 86400],
    [
      "timeoutMs",
      t("超时", "Timeout"),
      seconds ? "s" : "ms",
      seconds ? 1 : 1000,
      seconds ? 60 : 60000,
    ],
    ["toleranceMs", t("切换容差", "Tolerance"), "ms", 0, 10000],
  ];
  const standard: Probe = {
    intervalSeconds: caps.defaults.interval,
    timeoutMs: caps.defaults.timeout * (seconds ? 1000 : 1),
    url: caps.defaults.url,
    toleranceMs: caps.defaults.tolerance,
  };
  return (
    <>
      {manual && (
        <p>
          {t(
            "手动选择不执行自动测速。",
            "Manual groups do not run automatic checks.",
          )}
        </p>
      )}
      {(!manual || Object.keys(value).length > 0) && (
        <>
          <div className="pg-probe">
            {fields.map(([id, title, unit, min, max]) => {
              const scale = id === "timeoutMs" && seconds ? 1000 : 1;
              const disabled = manual || (id === "toleranceMs" && !tolerance);
              const raw = value[id],
                inherited = defaults[id] ?? standard[id],
                effective = raw ?? inherited;
              const fmt = (number: number | string | undefined) =>
                typeof number === "number"
                  ? String(number / scale)
                  : number || "";
              const bad =
                id === "timeoutMs" && seconds && Number(effective) % 1000 !== 0;
              return (
                <label key={id}>
                  <div className="rt-bar">
                    <b>
                      {title} {seconds && id === "toleranceMs" ? "" : unit}
                    </b>
                    <Badge tone={bad ? "warn" : ""}>
                      {disabled
                        ? t("不适用", "Unavailable")
                        : raw === undefined
                          ? t("继承", "Inherited")
                          : t("已覆盖", "Override")}
                    </Badge>
                  </div>
                  {change && (
                    <input
                      data-field={id}
                      aria-label={title}
                      type={id === "url" ? "text" : "number"}
                      min={id === "url" ? undefined : min}
                      max={id === "url" ? undefined : max}
                      step={1}
                      disabled={disabled}
                      value={fmt(raw)}
                      placeholder={disabled ? "—" : fmt(inherited)}
                      onChange={(e) => {
                        const next = { ...value };
                        if (!e.target.value) delete next[id];
                        else if (id === "url") next.url = e.target.value;
                        else next[id] = e.target.valueAsNumber * scale;
                        change(next);
                      }}
                    />
                  )}
                  <small>
                    {disabled
                      ? id === "toleranceMs"
                        ? seconds
                          ? t(
                              "容差单位待核验，不继承",
                              "Unit unverified. No inheritance.",
                            )
                          : t("仅自动测速择优", "Fastest only")
                        : "—"
                      : t("生效 ", "Effective ") + fmt(effective) + " " + unit}
                  </small>
                  {bad && !disabled && (
                    <strong className="pg-danger">
                      {t(
                        "必须为整秒，不自动取整。",
                        "Whole seconds only. No rounding.",
                      )}
                    </strong>
                  )}
                  {disabled && raw !== undefined && (
                    <strong className="pg-danger">
                      {t("不兼容的值 ", "Incompatible value ")}
                      {String(raw)}{" "}
                      {change && (
                        <button
                          onClick={(e) => {
                            e.preventDefault();
                            const v = { ...value };
                            delete v[id];
                            change(v);
                          }}
                        >
                          {t("移除", "Clear")}
                        </button>
                      )}
                    </strong>
                  )}
                </label>
              );
            })}
          </div>
          <small>
            {t(
              "公开 HTTPS，无凭据或片段，最长 512 字节。仅客户端使用，Hub 不会访问。间隔 30–86,400 秒，超时须短于间隔。",
              "Public HTTPS, no credentials or fragment, up to 512 bytes. Used by the client only. Interval 30–86,400 seconds, timeout below interval.",
            )}{" "}
            {seconds
              ? t("超时 1–60 整秒。", "Timeout 1–60 whole seconds.")
              : t(
                  "超时 1000–60000 ms，容差 0–10000 ms。",
                  "Timeout 1000–60000 ms, tolerance 0–10000 ms.",
                )}
          </small>
        </>
      )}
    </>
  );
}
