import type { RecordItem } from "./models";
export type PlotPoint = { at: number; value: number | null; gap?: number };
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
  day: "日",
  month: "月",
  quarter: "季",
  year: "年",
  once: "一次性",
};
export function renewal(a?: Asset) {
  if (!a?.expires) return "";
  const days = Math.ceil((a.expires - Date.now() / 1000) / 86400);
  return days <= 0 ? "已到期" : days <= a.lead ? days + " 天后到期" : "";
}
export interface Snapshot extends RecordItem {
  asset?: Asset;
  id: string;
  grp: string;
  os?: string;
  online?: boolean | null;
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
  if (!finite(v)) return "运行时间未知";
  return (
    "运行 " +
    (v >= 86400 ? Math.floor(v / 86400) + " 天 " : "") +
    (v < 3600
      ? Math.floor(v / 60) + " 分钟"
      : Math.floor((v % 86400) / 3600) + " 小时")
  );
}
export const resourceNames: Record<string, string> = {
  renewal: "续费提醒",
  host: "CPU",
  offline: "离线",
  memory: "内存",
  disk: "磁盘",
  rx: "下载",
  tx: "上传",
  load: "负载",
  gpu: "GPU",
  processes: "进程",
  connections: "连接",
};
export const targetName = (s: string) =>
  resourceNames[s.replace(/^resource-/, "")] ||
  s.replace(/^resource-/, "").replace(/^svc-/, "服务 ");
const carriers: Record<string, string> = {
  ct: "电信",
  cu: "联通",
  cm: "移动",
  bgp: "BGP",
  telecom: "电信",
  unicom: "联通",
  mobile: "移动",
};
export const lineName = (s: string, c?: string) =>
  carriers[(c || s).toLowerCase()] || c || targetName(s);
export const slow = (s: Reading) =>
  s.ok === false || Number(s.loss) > 0 || Number(s.ms) >= 180;
export function risk(h: Snapshot) {
  const t = h.traffic;
  if (h.online === false) return "离线";
  if (!h.online) return "等待采集";
  if (h.lines?.some((s) => s.ok === false)) return "线路中断";
  if ([h.cpu, h.memory, h.disk].some((n) => finite(n) && n >= 85))
    return "资源紧张";
  if (t?.limit && Number(t.bytes) >= t.limit * 0.85) return "流量预警";
  if (h.lines?.some(slow)) return "线路波动";
  if (renewal(h.asset)) return renewal(h.asset);
  if (h.alerts?.length) return "告警中";
  if (h.lines?.some((s) => !s.at)) return "线路缺测";
  return "正常";
}
export const severity = (h: Snapshot) =>
  h.online === false ? 3 : !h.online ? 1 : risk(h) === "正常" ? 0 : 2;
