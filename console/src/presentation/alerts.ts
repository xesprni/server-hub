import { phrase, txt } from "../locale";
import { dictionary, statuses } from "./terms";

export const incidentType = statuses({
  offline: ["主机离线", "Host offline", "crit"],
  recovered: ["已恢复", "Recovered", "ok"],
  expired: ["已到期", "Expired", "crit"],
  expiring: ["即将到期", "Expiring soon", "warn"],
  resource: ["资源告警", "Resource alert", "crit"],
  service: ["服务异常", "Service failure", "crit"],
  interrupted: ["监测中断", "Monitoring interrupted", "crit"],
  single: ["单点探测异常", "Single-probe failure", "warn"],
  regional: ["区域探测异常", "Regional probe failure", "warn"],
  multi: ["多地区探测异常", "Multi-region failure", "crit"],
});
export const priorities = {
  info: txt("提示", "Info"),
  warning: txt("警告", "Warning"),
  high: txt("高", "High"),
  critical: txt("严重", "Critical"),
};
export const channels = {
  inbox: txt("站内通知", "Inbox"),
  smtp: txt("邮件", "Email"),
  webhook: "Webhook",
  telegram: "Telegram",
};
function term(dict: Record<string, string>, key: string) {
  return Object.hasOwn(dict, key) ? dict[key] : key;
}
export const priorityName = (key: string) => term(priorities, key);
export const channelName = (key: string) => term(channels, key);
const carriers = dictionary({
  ct: ["电信", "Telecom"],
  telecom: ["电信", "Telecom"],
  电信: ["电信", "Telecom"],
  cu: ["联通", "Unicom"],
  unicom: ["联通", "Unicom"],
  联通: ["联通", "Unicom"],
  cm: ["移动", "Mobile"],
  mobile: ["移动", "Mobile"],
  移动: ["移动", "Mobile"],
  bgp: ["BGP", "BGP"],
});
function carrierName(value: string) {
  const id = value.toLowerCase(),
    name = carriers(id);
  return name === id ? value : name;
}
export const lineCode = (id: string) =>
  ["ct", "cu", "cm", "bgp"].includes(id.toLowerCase()) ? id.toUpperCase() : id;
export function lineName(source: string, carrier?: string) {
  return carrierName(carrier || source);
}
// Only the reserved resource namespace represents a metric. Other identifiers
// (including a probe named "memory") must not be reinterpreted.
const metrics = dictionary({
  host: ["CPU 使用率", "CPU usage"],
  offline: ["主机连通性", "Host availability"],
  renewal: ["续费提醒", "Renewal"],
  "monitor-transport": ["监控上报连接", "Telemetry connection"],
  "resource-memory": ["内存使用率", "Memory usage"],
  "resource-disk": ["磁盘使用率", "Disk usage"],
  "resource-rx": ["网络下载速率", "Download rate"],
  "resource-tx": ["网络上传速率", "Upload rate"],
  "resource-load": ["系统负载", "System load"],
  "resource-gpu": ["GPU 使用率", "GPU usage"],
  "resource-processes": ["进程数", "Process count"],
  "resource-connections": ["连接数", "Connection count"],
  "resource-swap": ["交换分区使用率", "Swap usage"],
});
export function targetName(source: string) {
  if (source.startsWith("svc-")) return phrase("服务 ") + source.slice(4);
  const metric = metrics(source);
  if (metric !== source) return metric;
  if (source.startsWith("resource-"))
    return txt("其他资源", "Other resource") + " · " + source.slice(9);
  return lineName(source);
}
export function eventLevel(level: number) {
  return (
    [
      txt("恢复", "Recovery"),
      txt("异常", "Failure"),
      txt("跨地区异常", "Multi-region failure"),
    ][level] ?? String(level)
  );
}
export const capacityLevel = statuses({
  critical: ["超出预算", "Over budget", "crit"],
  warning: ["接近预算", "Near budget", "warn"],
  normal: ["预算内", "Within budget", "ok"],
});
