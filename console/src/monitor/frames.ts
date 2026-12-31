import type { Frame } from "../models";
import type { Snapshot } from "../telemetry";
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const optional = (v: unknown) => v == null || Number.isFinite(v);
const sample = (s: unknown) =>
  record(s) &&
  typeof s.source === "string" &&
  s.source.length > 0 &&
  (s.ok == null || typeof s.ok === "boolean") &&
  optional(s.value) &&
  (s.detail == null ||
    (record(s.detail) &&
      (s.detail.carrier == null || typeof s.detail.carrier === "string") &&
      optional(s.detail.loss) &&
      (s.detail.disk == null ||
        (Array.isArray(s.detail.disk) && s.detail.disk.every(record)))));
export const isFrame = (v: unknown): v is Frame =>
  record(v) &&
  Number.isSafeInteger(v.at) &&
  Array.isArray(v.samples) &&
  v.samples.every(sample);
export const isSnapshot = (v: unknown): v is Snapshot =>
  record(v) &&
  typeof v.id === "string" &&
  ((v.online === null && v.at == null) ||
    (typeof v.online === "boolean" && Number.isSafeInteger(v.at))) &&
  ["cpu", "memory", "disk", "rx", "tx", "uptime"].every((k) =>
    optional(v[k]),
  ) &&
  (v.traffic == null ||
    (record(v.traffic) &&
      ["bytes", "limit", "reset"].every((k) =>
        optional((v.traffic as Record<string, unknown>)[k]),
      ))) &&
  Array.isArray(v.lines) &&
  v.lines.every(
    (l) =>
      sample(l) &&
      record(l) &&
      optional(l.ms) &&
      optional(l.loss) &&
      (l.carrier == null || typeof l.carrier === "string"),
  ) &&
  Array.isArray(v.alerts) &&
  v.alerts.every((k) => typeof k === "string");
