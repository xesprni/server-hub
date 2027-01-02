import { txt as t } from "../../locale";
import {
  labels,
  exits,
  defaultTarget,
  planPolicies,
  type Spec,
} from "../model";
export type GroupKind = "select" | "url-test" | "fallback" | "load-balance";
export type Probe = {
  lazy?: boolean;
  strategy?: string;
  url?: string;
  intervalSeconds?: number;
  timeoutMs?: number;
  toleranceMs?: number;
};
export type NodeOption = { id: number; name: string; region: string };
export type Filter = {
  kind: "filter";
  field: "region" | "name";
  mode: "keyword" | "regex";
  include: string[];
  exclude: string[];
  sort: "id-asc" | "name-asc" | "name-desc";
};
export type Member =
  | { kind: "node_group"; group_id: number }
  | { kind: "node"; nodeId: number }
  | { kind: "group"; groupId: string }
  | { kind: "builtin"; value: "DIRECT" | "REJECT" | "PASS" | "PROXY" }
  | Filter;
export type Group = {
  includeAll?: boolean;
  disabled?: boolean;
  id: string;
  name: string;
  type: GroupKind;
  members: Member[];
  probe: Probe;
};
export type Caps = {
  types: Record<
    GroupKind,
    { nested: boolean; builtins: string[]; probe: boolean; tolerance: boolean }
  >;
  defaults: {
    url: string;
    interval: number;
    timeout: number;
    tolerance?: number;
  };
  timeoutUnit: string;
  maxGroups: number;
  maxDepth: number;
};
export type Resolved = {
  id: string;
  name: string;
  depth: number;
  ordered?: string[];
  probe: Caps["defaults"] | null;
  members?: { matched: number; duplicates: number; values: string[] }[];
};
export type Layout = {
  matchedMembers?: Record<string, number[]>;
  structureValid: boolean;
  authorized: boolean;
  groups: Resolved[];
  depth: number;
  warnings: number;
  errors: {
    code: string;
    group: string;
    path?: string[];
    reference?: string;
  }[];
};
export const types: Record<GroupKind, string> = {
  select: t("手动选择", "Manual selection"),
  "url-test": t("自动测速择优", "Fastest by latency"),
  fallback: t("故障转移", "Failover"),
  "load-balance": t("负载均衡", "Load balancing"),
};
export const filter = (): Filter => ({
  kind: "filter",
  field: "name",
  mode: "keyword",
  include: [],
  exclude: [],
  sort: "id-asc",
});
export const nameOf = (s: Spec, k: string) =>
  s.proxyGroups?.find((g) => g.id === k)?.name ?? labels[k] ?? k;
export function targets(s: Spec) {
  return s.proxyGroups
    ? [
        ...s.proxyGroups.filter((x) => !x.disabled).map((x) => x.id),
        "DIRECT",
        "REJECT",
      ]
    : [...new Set([...planPolicies(s), ...exits])];
}
// "Default" is a stable legacy ID. Display names and array order are not destinations.
export const initialTarget = (s: Spec) =>
  targets(s).includes("Default") ? "Default" : "";
export const chooseTarget = () => t("请选择目标策略", "Choose a destination");
export function uses(s: Spec, id: string) {
  const refs: string[] = [];
  const profile = s.profile ?? s.distribution?.profile;
  if (s.terminal === id) refs.push(t("最终兜底", "Final route"));
  for (const x of s.sources)
    for (const i of x.items) if (i.target === id) refs.push(i.path);
  for (const x of [...s.rules, ...s.additions])
    if (x.target === id) refs.push(x.value);
  for (const x of s.definitions || []) if (x.target === id) refs.push(x.code);
  for (const x of [
    ...(profile?.guards || []),
    ...(profile?.exceptions || []),
    ...(profile?.bypass || []),
    ...(profile?.before || []),
    ...(profile?.after || []),
  ])
    if (x.target === id) refs.push(x.condition);
  return refs;
}
export const children = (g: Group) =>
  g.members.flatMap((m) => (m.kind === "group" ? [m.groupId] : []));
export function parents(groups: Group[], key: string) {
  return groups.filter((g) => children(g).includes(key));
}
export function route(groups: Group[], start: string, end: string): string[] {
  const todo = [[start]],
    seen = new Set<string>();
  while (todo.length) {
    const path = todo.shift()!;
    const key = path.at(-1)!;
    if (key === end) return path;
    if (seen.has(key)) continue;
    seen.add(key);
    const item = groups.find((x) => x.id === key);
    if (item) for (const id of children(item)) todo.push([...path, id]);
  }
  return [];
}
export function templates(s: Spec): Group[] {
  const profile = [
    ...(s.profile?.guards || []),
    ...(s.profile?.exceptions || []),
    ...(s.profile?.bypass || []),
    ...(s.profile?.before || []),
    ...(s.profile?.after || []),
  ];
  const ids = [
    ...new Set([
      "All",
      ...planPolicies(s),
      s.terminal,
      ...s.sources.flatMap((x) => x.items.map((y) => y.target)),
      ...s.rules.map((x) => x.target),
      ...s.additions.map((x) => x.target),
      ...(s.definitions || []).map((x) => x.target),
      ...Object.values(s.targets),
      ...profile.map((x) => x.target),
      ...Object.values(s.profile?.defaults ?? {}),
    ]),
  ].filter((id) => !["DIRECT", "REJECT", "Advertising"].includes(id));
  return ids.map((id) => {
    const next = s.targets[id] || defaultTarget(id, s);
    const m: Member =
      id === "All"
        ? filter()
        : exits.includes(id)
          ? { ...filter(), field: "region", include: [id] }
          : next === "DIRECT" || next === "REJECT"
            ? { kind: "builtin", value: next }
            : { kind: "group", groupId: next };
    return {
      id,
      name: labels[id] || id,
      type: "select",
      probe: {},
      members: [m],
    };
  });
}
export function problem(code: string) {
  return (
    (
      {
        "invalid-name": t(
          "名称重复、保留或含格式分隔符",
          "Duplicate, reserved or invalid name",
        ),
        "invalid-id": t("组编号无效或重复", "Invalid or duplicate ID"),
        "missing-child": t("子组不存在", "Missing child"),
        "disabled-child": t(
          "子组已停用，请重新启用或解除引用",
          "Disabled child group. Enable it or remove the reference.",
        ),
        "missing-target": t("出口引用已失效", "Missing destination"),
        "invalid policy graph": t(
          "策略组图无效，请核对成员和嵌套关系",
          "Check group membership and nesting",
        ),
        "reject-becomes-primary": t(
          "REJECT 不能意外升为首选，请更换替代组",
          "Choose a replacement that does not promote REJECT",
        ),
        "confirm direct exit": t("请确认直连出口", "Confirm direct routing"),
        "protected rule": t(
          "受保护规则已变化，请重新检查引用",
          "Protected rule changed. Review references.",
        ),
        "empty-group": t("没有有效成员", "No effective members"),
        "unavailable-member": t(
          "手选节点已失效或无权访问",
          "Selected node unavailable or unauthorized",
        ),
        "subscription-unavailable": t(
          "请选择可用订阅或核对授权",
          "Check subscription access and eligibility",
        ),
        "nested-automatic": t(
          "当前客户端仅验证手动父组嵌套",
          "Only manual parents supported for this client",
        ),
        "invalid-filter": t(
          "条件、正则或数量超限",
          "Invalid filter, expression or limit",
        ),
        cycle: t("存在循环引用", "Reference cycle"),
        "too-deep": t("超过八层", "Depth exceeds eight"),
        "probe-url": t(
          "请输入无凭据、无片段的公开 HTTPS 网址",
          "Use public HTTPS without a fragment or credentials",
        ),
        "probe-interval": t(
          "间隔须为 30–86400 秒",
          "Interval must be 30–86400 s",
        ),
        "probe-timeout": t(
          "超时必须在 1–60 秒且短于间隔",
          "Timeout must be 1–60 s and below interval",
        ),
        "whole-seconds": t(
          "超时须为整秒，不能自动取整",
          "Timeout requires whole seconds. No rounding.",
        ),
        "probe-tolerance": t(
          "容差须为 0–10000 毫秒",
          "Tolerance must be 0–10000 ms",
        ),
        "unsupported-tolerance": t(
          "此类型或客户端不支持自定义容差",
          "Unsupported tolerance",
        ),
        "unsupported-builtin": t(
          "此组不支持该内置出口",
          "Unsupported built-in member",
        ),
        "node-name-collision": t(
          "与导出节点同名",
          "Name collides with an exported node",
        ),
        "manual-probe": t(
          "手动组不能设置自动测速",
          "Manual groups reject probes",
        ),
        "no-groups": t("请添加策略组", "Add a policy group"),
      } as Record<string, string>
    )[code] || code
  );
}
