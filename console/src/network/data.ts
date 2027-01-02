import { useEffect, useState } from "react";
import { request } from "../api";
import type { Plan } from "../routing/model";
export type Tag = { id: number; slug: string; name: string; color: string };
export type NodeRow = {
  id: number;
  name: string;
  region_code: string;
  groups: Tag[];
  online: boolean;
  online_status: string;
  grp: string;
  address: string;
  port: number;
  enabled: boolean;
  revoked: boolean;
  machine?: number;
  host?: string;
  service?: string;
  routes: unknown[];
};
type Reference = {
  id: string | number;
  name: string;
  product_id?: string;
  only?: boolean;
  policy_groups?: string[];
};
export type Group = Tag & {
  description: string;
  match_mode: "explicit" | "rule" | "hybrid";
  rule_filter: { regions: string[]; keyword: string };
  member_ids: number[];
  excluded_node_ids: number[];
  members: NodeRow[];
  total_count: number;
  online_count: number;
  region_counts: Record<string, number>;
  revision: number;
  references: Record<
    "routing_plans" | "subscriptions" | "commerce_plans",
    Reference[]
  >;
  ref_counts: Record<string, number>;
};
export type Coverage = {
  region_counts: Record<string, number>;
  online_count: number;
  total_count: number;
  coverage_warning_count: number;
  coverage: {
    name: string;
    id: string;
    status: "covered" | "empty" | "fallback";
    count: number;
  }[];
  suggested_group_ids: number[];
};
export type Subscription = Coverage & {
  id: number;
  name: string;
  display_name: string;
  remark: string;
  owner_kind: string;
  customer_id?: string;
  customer_summary?: { name: string; id: string };
  node_group_ids: number[];
  node_groups: Tag[];
  explicit_node_ids: number[];
  excluded_node_ids: number[];
  delivery_mode: "routing" | "nodes_only";
  routing_plan_id?: number;
  routing_plan_summary?: {
    id: number;
    name: string;
    client: string;
    revision: number;
    enabled: boolean;
  };
  quota_bytes: number;
  used_bytes: number;
  reset_period_days: number;
  expires_at: number;
  since: number;
  enabled: boolean;
  active: boolean;
  revision: number;
  managed: boolean;
  nodes_readiness: {
    id: number;
    online: boolean;
    name: string;
    group_ids: number[];
    region_code: string;
    ack_at: number;
    version: number;
    reason: string;
  }[];
};
export type Directory = {
  items: Group[];
  unassigned_node_count: number;
  node_count: number;
  online_count: number;
};
export type Options = {
  customers: { id: string; name: string }[];
  offers: {
    id: string;
    name: string;
    quota: number;
    days: number;
    group: number;
    plan?: number;
  }[];
};
export type Store = {
  directory: Directory;
  nodes: NodeRow[];
  subs: Subscription[];
};
export const read = <T>(path: string, signal?: AbortSignal) =>
  request<T>("/api/" + path, undefined, "GET", undefined, signal);
export const change = <T = unknown>(
  path: string,
  body: Record<string, unknown>,
  method = "POST",
  signal?: AbortSignal,
) => request<T>("/api/" + path, body, method, undefined, signal);
export const mutate = (
  path: string,
  body: Record<string, unknown>,
  method = "PATCH",
  key?: string,
) => request(path, body, method, undefined, undefined, key);
export const loadPlans = (signal: AbortSignal) =>
  request<Plan[]>("/routing/plans", undefined, "GET", undefined, signal);
export const message = (e: unknown) =>
  (e as { status: number })?.status === 409
    ? "数据或引用已变更，请刷新后重试。"
    : e instanceof Error
      ? e.message
      : "操作未完成";
export const toggle = <T>(list: T[], value: T) =>
  list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
export const stamp = (s: number) =>
  s ? new Date(s * 1000).toLocaleString("zh-CN", { hour12: false }) : "—";
export const amount = (v: number) =>
  v >= 1e12
    ? (v / 1e12).toFixed(2) + " TB"
    : v >= 1e9
      ? Number((v / 1e9).toFixed(2)) + " GB"
      : v
        ? Number((v / 1e6).toFixed(2)) + " MB"
        : "0 GB";
export const pct = (s: Subscription) =>
  s.quota_bytes ? Math.round((100 * s.used_bytes) / s.quota_bytes) : 0;
export const days = (s: Subscription) =>
  Math.ceil((s.expires_at * 1000 - Date.now()) / 86400000);
async function collect<T extends { id: number }>(
  path: string,
  param: string,
  signal: AbortSignal,
) {
  const list: T[] = [];
  for (;;) {
    const rows = await read<T[]>(
      path + (list.length ? "?" + param + "=" + list.at(-1)!.id : ""),
      signal,
    );
    list.push(...rows);
    if (rows.length < 500) return list;
  }
}
export const inventory = (signal: AbortSignal) =>
  collect<NodeRow>("nodes", "after", signal);
export function useNetwork(refresh: number) {
  const [store, set] = useState<Store>(),
    [error, fail] = useState(""),
    [version, bump] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    Promise.all([
      read<Directory>("node-groups", c.signal),
      inventory(c.signal),
      collect<Subscription>("subscriptions", "before", c.signal),
    ])
      .then(([directory, nodes, subs]) => {
        if (!c.signal.aborted) {
          set({ directory, nodes, subs });
          fail("");
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(message(e));
      });
    const timer = setInterval(() => {
      if (!document.hidden) bump((x) => x + 1);
    }, 30000);
    return () => {
      c.abort();
      clearInterval(timer);
    };
  }, [refresh, version]);
  return { store, error, reload: () => bump((x) => x + 1) };
}
