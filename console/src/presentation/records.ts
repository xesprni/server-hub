import { groupName } from "../monitor/fleet/locations";
import { txt, phrase } from "../locale";
import type { Row } from "../models";
import { bytes, uptime } from "../telemetry";
import { nav } from "../navigation";
import {
  channelName,
  incidentType,
  priorityName,
  eventLevel,
  capacityLevel,
  targetName,
  lineName,
} from "./alerts";
import {
  engineName,
  operationName,
  optionName,
  permissionName,
  serviceState,
  systemName,
  workflowState,
} from "./operations";
import { auditAction, responseCode } from "./audit";
import { localTime, type DisplayValue } from "./terms";
import { heading } from "./headings";

// Context is derived from the original record, never from localized labels.
export function domain(row: Row, page = "") {
  if (
    page === "notifications" ||
    ("source" in row && "status" in row && "host" in row && "at" in row)
  )
    return "notifications";
  if (
    page === "audit-events" ||
    ("action" in row && "actor" in row && "result" in row && "at" in row)
  )
    return "audit-events";
  if ("kernel_running" in row && "protocol" in row && "release_floor" in row)
    return "nodes";
  if ("estimatedBytes" in row && "streams" in row) return "usage";
  return page;
}
const dates = new Set([
  "at",
  "expires",
  "seen",
  "received",
  "billed_at",
  "retry",
  "period_start",
  "since",
  "collected",
  "time",
  "deadline",
  "created",
  "effective",
  "until",
  "retry_at",
  "delivered",
  "muteUntil",
]);
const sizes = new Set([
  "bytes",
  "used",
  "up",
  "down",
  "quota",
  "total",
  "size",
  "memory",
  "ram",
  "free",
  "swap",
  "swapTotal",
  "vram_bytes",
  "estimatedBytes",
  "written",
]);
const healthKeys = new Set([
  "enabled",
  "revoked",
  "active",
  "online",
  "healthy",
  "ok",
  "dead",
  "muted",
  "degraded",
  "ready",
]);
const plain = (text: string): DisplayValue => ({ text });
const multi = (values: unknown[], map: (key: string) => string) =>
  plain(values.map((v) => map(String(v))).join(" · ") || "—");

export function present(
  key: string,
  value: unknown,
  row: Row,
  page = "",
): DisplayValue {
  const area = domain(row, page),
    incident = area === "notifications";
  if (incident && (key === "points" || key === "single") && row.points === 0)
    return plain("—");
  if (incident && key === "delivered") {
    if (row.dead === true)
      return { text: txt("投递失败", "Delivery failed"), tone: "crit" };
    if (row.muted === true) return plain(txt("通知已静默", "Muted"));
    if (Array.isArray(row.channels) && !row.channels.includes("smtp"))
      return plain(txt("未选邮件", "Email not selected"));
  }
  if (value == null || value === "") return plain("—");
  if (key === "changed" && "quota" in row && "nodes" in row)
    return plain(localTime(value));
  if (dates.has(key) || (area === "nodes" && key === "synced"))
    return plain(localTime(value));
  if (typeof value === "boolean") {
    const text = value ? phrase("是") : phrase("否");
    if (!healthKeys.has(key)) return plain(text);
    const failure = ["dead", "degraded", "revoked"].includes(key);
    return {
      text,
      tone:
        key === "muted"
          ? "offline"
          : failure
            ? value
              ? "crit"
              : "offline"
            : value
              ? "ok"
              : "offline",
    };
  }
  if (Array.isArray(value)) {
    switch (key) {
      case "channels":
        return multi(value, channelName);
      case "policy":
      case "caps":
      case "permissions":
        return multi(value, permissionName);
      case "alerts":
        return multi(value, targetName);
      case "probes":
        return multi(value, (id) => lineName(id));
      case "resources":
        return multi(value, (id) => targetName("resource-" + id));
      case "menus":
        return multi(value, (id) => nav.find(([k]) => k === id)?.[1] ?? id);
      default:
        return multi(value, (id) => id);
    }
  }
  if (area === "audit-events") {
    if (key === "action")
      return plain(
        auditAction(String(value), row.request_id as string | undefined),
      );
    if (key === "result" && typeof value === "number")
      return responseCode(value);
  }
  if (incident) {
    if (key === "source") return plain(targetName(String(value)));
    if (key === "priority") return plain(priorityName(String(value)));
    if (key === "status") return incidentType(String(value));
    if (key === "level" && typeof value === "number")
      return plain(eventLevel(value));
  }
  if (typeof value === "number") {
    if (key === "uptime") return plain(uptime(value));
    if (key === "rx" || key === "tx") return plain(bytes(value, true));
    if (key === "quota" && value === 0) return plain(txt("不限", "Unlimited"));
    if (["up", "down", "total", "used", "quota"].includes(key))
      return plain(value.toLocaleString() + " B");
    if (sizes.has(key)) return plain(bytes(value));
    if (key === "gpu") return plain(value + "%");
    if (key === "gpu_temperature") return plain(value + " °C");
    if (area === "usage" && !Number.isInteger(value))
      return plain(Number(value.toFixed(2)).toLocaleString());
  }
  if (typeof value === "object") {
    const fields = value as Row;
    return plain(
      Object.entries(fields)
        .map(
          ([k, v]) => heading(k, area) + " " + present(k, v, fields, area).text,
        )
        .join(" · "),
    );
  }
  const v = String(value);
  if (key === "grp" && area === "hosts") return plain(groupName(v));
  switch (key) {
    case "state":
      return workflowState(v);
    case "source":
      if (v === "agent") return plain(txt("本机探针", "Local agent"));
      break;
    case "status":
      return serviceState(v);
    case "priority":
      return plain(priorityName(v));
    case "op":
    case "action":
      return plain(operationName(v));
    case "strategy":
    case "mode":
    case "kind":
      return plain(optionName(v));
    case "os":
      return plain(systemName(v));
    case "runtime":
      return plain(engineName(v));
    case "level":
    case "durationLevel":
      if (area === "usage") return capacityLevel(v);
      break;
    case "basis":
      if (area === "usage")
        return plain(
          txt(
            "按主机窗口、索引、过期清理及预留用量估算；另计告警、会话与实时流。",
            "Estimated from host windows, indexes, expiry and reserves. Alerts, sessions and live traffic are additional.",
          ),
        );
      break;
  }
  return plain(v);
}
export function matches(row: Row, query: string, page: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  // Preserve exact identifier and code searches, plus the terms shown on screen.
  if (JSON.stringify(row).toLowerCase().includes(q)) return true;
  return Object.entries(row).some(([key, v]) =>
    present(key, v, row, page).text.toLowerCase().includes(q),
  );
}
