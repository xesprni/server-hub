import { english, txt } from "../locale";
import type { Tone } from "../ui/status";

export interface DisplayValue {
  text: string;
  tone?: Tone;
}
type Pair = readonly [string, string];
type Terms = Record<string, Pair>;
export function dictionary(entries: Terms) {
  const values = new Map(Object.entries(entries));
  return (key: string) => values.get(key)?.[english ? 1 : 0] ?? key;
}
export function statuses(
  entries: Record<string, readonly [string, string, Tone]>,
) {
  const values = new Map(Object.entries(entries));
  return (key: string): DisplayValue => {
    const value = values.get(key);
    if (value) return { text: value[english ? 1 : 0], tone: value[2] };
    return {
      text: txt("未识别", "Unrecognized") + (key ? " · " + key : ""),
      tone: "missing",
    };
  };
}
const locale = english ? "en-GB" : "zh-CN";
const dates = new Intl.DateTimeFormat(locale, {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
export const zone =
  new Intl.DateTimeFormat(locale, { timeZoneName: "long" })
    .formatToParts(new Date())
    .find((part) => part.type === "timeZoneName")?.value ??
  dates.resolvedOptions().timeZone;
export function localTime(v: unknown) {
  if (v == null || v === "" || v === 0) return "—";
  const ms = typeof v === "number" ? v * 1000 : Date.parse(String(v));
  return Number.isFinite(new Date(ms).getTime()) ? dates.format(ms) : "—";
}
export const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString(locale, { hour12: false });
export const shortTime = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString(locale, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

// The API uses epoch seconds. Native datetime-local controls use local wall time.
export function timeInput(v: unknown) {
  const t = new Date(Number(v) * 1000);
  if (!Number(v) || !Number.isFinite(t.getTime())) return "";
  return new Date(t.getTime() - t.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}
