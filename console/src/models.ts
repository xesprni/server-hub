export type Row = Record<string, unknown>;
export interface Account {
  display?: boolean;
  commerce?: boolean;
  name: string;
  permissions: string[];
  menus: string[];
  groups: string[];
  scope: string;
}
export interface Instance {
  id: string;
  adopted: boolean;
  info: {
    runtime?: string;
    status?: string;
    version?: string;
    blocked?: string;
  };
}
export interface Host {
  revoked: boolean;
  rev: number;
  registered: boolean;
  os?: string;
  arch?: string;
  version?: string;
  seen?: number;
  id: string;
  grp: string;
  caps: string[];
  policy: string[];
  engines: Row;
}
export interface Transfer {
  transfer: string;
  meta: {
    state: string;
    digest: string;
    size: number;
    host: string;
    service: string;
    path: string;
    mode: string;
  };
  steps: { part: number; state: string }[];
  parts: number;
}
export interface Task {
  url: string;
  transfer: string;
}
export interface TaskData {
  body: string;
  version: string;
  sha256: string;
  size: number;
}
export interface Receipt {
  state: string;
  result?: { ok: boolean; error?: string; data: TaskData };
}
export interface Point {
  placeholder?: boolean;
  outage?: boolean;
  partial?: boolean;
  intervals?: [number, number][];
  outages?: [number, number][];
  at: number;
  value: number | null;
  gap?: number;
}
export interface Sample {
  source: string;
  ok?: boolean;
  value: number | null;
  detail?: Row;
}
export interface Frame {
  at: number;
  samples: Sample[];
}
export interface WindowRow {
  at: number;
  total: number;
  n: number;
  detail?: string;
}
export interface Trend {
  rows: Point[];
  coverage: number;
  missing: number;
  success: number | null;
  bytes: number;
}
export interface RecordItem extends Row {
  id?: string | number;
  name?: string;
  state?: string;
  actor?: string;
  plan?: {
    exception?: boolean;
    settings: { service: string; mode?: string };
    targets: { host: string }[];
  };
  rules?: { probes?: string[] };
  history?: {
    task?: number;
    action?: string;
    by?: string;
    rev?: number;
    evidence?: string;
  }[];
  cursor?: number;
  approvals?: { exception?: { by?: string }; approve?: { by?: string } };
}
export function output(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Row)
    : { data: value };
}
