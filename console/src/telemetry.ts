import { phrase } from "./locale";
import type { RecordItem } from "./models";
export type PlotPoint = {
  at: number;
  value: number | null;
  gap?: number;
  outage?: boolean;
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
export const resourceNames: Record<string, string> = {
  renewal: phrase("续费提醒"),
  host: "CPU",
  offline: phrase("离线"),
  memory: phrase("内存"),
  disk: phrase("磁盘"),
  rx: phrase("下载"),
  tx: phrase("上传"),
  load: phrase("负载"),
  gpu: "GPU",
  processes: phrase("进程"),
  connections: phrase("连接"),
};
export const targetName = (s: string) =>
  resourceNames[s.replace(/^resource-/, "")] ||
  s.replace(/^resource-/, "").replace(/^svc-/, phrase("服务 "));
const carriers: Record<string, string> = {
  ct: phrase("电信"),
  cu: phrase("联通"),
  cm: phrase("移动"),
  bgp: "BGP",
  telecom: phrase("电信"),
  unicom: phrase("联通"),
  mobile: phrase("移动"),
};
export const lineName = (s: string, c?: string) =>
  carriers[(c || s).toLowerCase()] ||
  carriers[s.toLowerCase()] ||
  c ||
  targetName(s);
export const slow = (s: Reading) =>
  s.ok === false || Number(s.loss) > 0 || Number(s.ms) >= 150;
export function risk(h: Snapshot) {
  const t = h.traffic;
  if (h.online === false) return phrase("离线");
  if (!h.online) return phrase("等待采集");
  if (h.lines?.some((s) => s.ok === false)) return phrase("线路中断");
  if ([h.cpu, h.memory, h.disk].some((n) => finite(n) && n >= 85))
    return phrase("资源紧张");
  if (t?.limit && Number(t.bytes) >= t.limit * 0.85) return phrase("流量预警");
  if (h.lines?.some(slow)) return phrase("线路波动");
  if (renewal(h.asset)) return renewal(h.asset);
  if (h.alerts?.length) return phrase("告警中");
  if (h.lines?.some((s) => !s.at)) return phrase("线路缺测");
  return phrase("正常");
}
export const severity = (h: Snapshot) =>
  h.online === false ? 3 : !h.online ? 1 : risk(h) === phrase("正常") ? 0 : 2;
