import { codeFor } from "./locations";
import { english, phrase, txt } from "../../locale";
import {
  type Asset,
  type Snapshot,
  bytes,
  renewal,
  finite,
  slow,
  resourceHigh,
  quotaHigh,
  cycles,
} from "../../telemetry";
import type { Tone } from "../../ui/status";
export function monthly(h: Snapshot) {
  const a = h.asset;
  if (!a || a.cycle === "once") return null;
  return (
    a.price *
    ({ day: 365 / 12, month: 1, quarter: 1 / 3, year: 1 / 12 }[a.cycle] ?? 0)
  );
}
const currencies = new Set(Intl.supportedValuesOf?.("currency"));
export function money(value: number, currency?: string | null) {
  if (!finite(value)) return "—";
  const code =
    typeof currency === "string" ? currency.trim().toUpperCase() : "";
  if (!/^[A-Z]{3}$/.test(code) || (currencies.size && !currencies.has(code))) {
    const amount = value.toLocaleString(english ? "en-US" : "zh-CN", {
      maximumFractionDigits: 2,
    });
    return amount + " · " + txt("币种未知", "Unknown currency");
  }
  return new Intl.NumberFormat(english ? "en-US" : "zh-CN", {
    style: "currency",
    currency: code,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}
export const price = (a: Asset) =>
  money(a.price, a.currency) +
  "/" +
  (english
    ? ({ month: "mo", year: "yr", quarter: "qtr" } as Record<string, string>)[
        a.cycle
      ] || cycles[a.cycle]
    : cycles[a.cycle]);
export function expiry(a: Asset) {
  if (!a.expires) return "";
  return (
    renewal(a) ||
    new Date(a.expires * 1000).toLocaleDateString(english ? "en-GB" : "zh-CN") +
      txt(" 到期", " exp")
  );
}
export function spend(hosts: Snapshot[], factor = 1) {
  const totals = new Map<string, number>();
  for (const h of hosts) {
    const current = monthly(h);
    if (h.asset && current != null)
      totals.set(
        h.asset.currency,
        current + (totals.get(h.asset.currency) ?? 0),
      );
  }
  return [...totals].map(([c, v]) => money(v * factor, c)).join(" + ") || "—";
}
export function quota(h: Snapshot) {
  const t = h.traffic;
  const percent =
    t?.limit && finite(t.bytes) ? Math.round((100 * t.bytes) / t.limit) : null;
  return {
    percent,
    label:
      bytes(t?.bytes) +
      (t?.limit ? " / " + bytes(t.limit) : "") +
      (percent != null ? " (" + percent + "%)" : ""),
    high: quotaHigh(h),
  };
}
export const flags = {
  all: () => true,
  risk: (h: Snapshot) => tone(h) !== "ok",
  offline: (h: Snapshot) => h.online === false,
  carrier: (h: Snapshot) =>
    !!h.online && !!h.lines?.some((s) => !s.at || slow(h, s)),
  resource: (h: Snapshot) => !!h.online && resourceHigh(h),
  quota: (h: Snapshot) => quota(h).high,
  expiry: (h: Snapshot) => !!renewal(h.asset),
};
export function tone(h: Snapshot): Tone {
  if (h.online === false) return "offline";
  if (!h.online) return "missing";
  if (
    h.lines?.some((s) => s.ok === false) ||
    flags.resource(h) ||
    renewal(h.asset) === phrase("已到期")
  )
    return "crit";
  if (
    flags.quota(h) ||
    flags.expiry(h) ||
    h.alerts?.length ||
    h.lines?.some((s) => slow(h, s))
  )
    return "warn";
  return h.lines?.some((s) => !s.at) ? "missing" : "ok";
}
export const priority = (h: Snapshot) =>
  h.online === false
    ? 6
    : h.lines?.some((s) => s.ok === false)
      ? 5
      : tone(h) === "crit"
        ? 4
        : tone(h) === "warn"
          ? 3
          : tone(h) === "missing"
            ? 2
            : 0;
export const triage = {
  all: txt("全部节点", "All"),
  risk: txt("全部异常", "Issues"),
  offline: phrase("离线"),
  carrier: txt("线路异常", "Path risk"),
  resource: txt("资源紧张", "High usage"),
  quota: phrase("流量预警"),
  expiry: txt("到期风险", "Expiry risk"),
};
export const regionCode = (h: Snapshot) => codeFor(h.asset?.region);
export const osName = (h: Snapshot) =>
  h.os === "macos"
    ? "macOS"
    : h.os
      ? h.os.charAt(0).toUpperCase() + h.os.slice(1)
      : "—";
