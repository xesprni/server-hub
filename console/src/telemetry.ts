import { phrase } from "./locale";
import type { RecordItem } from "./models";
export type PlotPoint = {
  at: number;
  value: number | null;
  gap?: number;
  outage?: boolean;
  outageCount?: number;
  peak?: number;
  min?: number;
  weight?: number;
  coverage?: number;
  legacy?: boolean;
  partial?: boolean;
  intervals?: [number, number][];
  outages?: [number, number][];
};
export type Reading = {
  source: string;
  at?: number;
  ms?: number | null;
  ok?: boolean;
  loss?: number;
  carrier?: string;
};
export interface Asset {
  region: string;
  lat: number | null;
  lon: number | null;
  tags: string[];
  price: number;
  currency: string;
  cycle: string;
  expires: number;
  lead: number;
}
export const cycles: Record<string, string> = {
  day: phrase("日"),
  month: phrase("月"),
  quarter: phrase("季"),
  year: phrase("年"),
  once: phrase("一次性"),
};
export function renewal(a?: Asset) {
  if (!a?.expires) return "";
  const days = Math.ceil((a.expires - Date.now() / 1000) / 86400);
  return days <= 0
    ? phrase("已到期")
    : days <= a.lead
      ? days + phrase(" 天后到期")
      : "";
}
export interface Snapshot extends RecordItem {
  asset?: Asset;
  id: string;
  grp: string;
  switches?: string[];
  thresholds?: Record<string, number>;
  trafficWarning?: number;
  os?: string;
  online?: boolean | null;
  timeout?: number;
  at?: number;
  cpu?: number;
  memory?: number;
  disk?: number;
  rx?: number;
  tx?: number;
  uptime?: number;
  traffic?: {
    bytes: number | null;
    limit: number;
    reset: number;
    start: number;
    adjust: number;
    days: number;
  };
  lines?: Reading[];
  alerts?: string[];
  probes?: string[];
}
export const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
export const format = (v?: number | null, suffix = "") =>
  finite(v) ? Number(v.toFixed(1)) + suffix : "—";
export function bytes(v?: number | null, rate = false) {
  if (!finite(v)) return "—";
  const i = Math.min(
    5,
    Math.max(0, Math.floor(Math.log10(Math.max(1, Math.abs(v))) / 3)),
  );
  return format(
    v / 1000 ** i,
    " " + ["B", "KB", "MB", "GB", "TB", "PB"][i] + (rate ? "/s" : ""),
  );
}
export function uptime(v?: number) {
  if (!finite(v)) return phrase("运行时间未知");
  return (
    phrase("运行 ") +
    (v >= 86400 ? Math.floor(v / 86400) + phrase(" 天 ") : "") +
    (v < 3600
      ? Math.floor(v / 60) + phrase(" 分钟")
      : Math.floor((v % 86400) / 3600) + phrase(" 小时"))
  );
}
export { targetName, lineName } from "./presentation/alerts";
export const threshold = (h: Snapshot, k: string) =>
  h.thresholds && Object.hasOwn(h.thresholds, k) && finite(h.thresholds[k])
    ? h.thresholds[k]
    : undefined;
export const exceeded = (v: unknown, limit?: number) =>
  finite(v) && limit != null && v > limit;
export const resourceHigh = (h: Snapshot) =>
  [
    ["cpu", "host"],
    ["memory", "resource-memory"],
    ["disk", "resource-disk"],
    ["rx", "resource-rx"],
    ["tx", "resource-tx"],
  ].some(([k, source]) => exceeded(h[k], threshold(h, source)));
export const quotaHigh = (h: Snapshot) => {
  const t = h.traffic;
  return (
    !!t?.limit &&
    finite(t.bytes) &&
    t.bytes * 100 >= t.limit * (h.trafficWarning ?? 100)
  );
};
export const slow = (h: Snapshot, s: Reading) =>
  s.ok === false ||
  Number(s.loss) > 0 ||
  exceeded(s.ms, threshold(h, s.source));
export function risk(h: Snapshot) {
  if (h.online === false) return phrase("离线");
  if (!h.online) return phrase("等待采集");
  if (h.lines?.some((s) => s.ok === false)) return phrase("线路中断");
  if (resourceHigh(h)) return phrase("资源紧张");
  if (quotaHigh(h)) return phrase("流量预警");
  if (h.lines?.some((s) => slow(h, s))) return phrase("线路波动");
  if (renewal(h.asset)) return renewal(h.asset);
  if (h.alerts?.length) return phrase("告警中");
  if (h.lines?.some((s) => !s.at)) return phrase("线路缺测");
  return phrase("正常");
}
export const severity = (h: Snapshot) =>
  h.online === false ? 3 : !h.online ? 1 : risk(h) === phrase("正常") ? 0 : 2;
