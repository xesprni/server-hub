import { txt } from "../locale";
export type Client = "mihomo" | "shadowrocket";
export type Origin = {
  compose?: boolean;
  repo: string;
  reference: string;
  path: string;
  adapter:
    | "routeviews"
    | "v2fly"
    | "meta"
    | "classical"
    | "publication"
    | "domains"
    | "cidr"
    | "clash"
    | "china"
    | "dnsmasq"
    | "tracker"
    | "autoproxy"
    | "hosts";
};
export type Source = {
  system?: boolean;
  canSync?: boolean;
  canEnable?: boolean;
  syncRetryAt?: number;
  canSchedule?: boolean;
  id: number;
  name: string;
  origin: Origin;
  group: string;
  enabled: boolean;
  intervalHours: number;
  revision: number;
  canEdit: boolean;
  version: string;
  state: string;
  checkedAt: number;
  retryAt?: number;
  syncedAt: number;
  error: string;
  summary: {
    access?: string;
    canDeliver?: boolean;
    canDeliverDns?: boolean;
    permittedFiles?: string[];
    detectedLicense?: string;
    input?: string;
    referenceOnly?: boolean;
    commit: string;
    license: string;
    verifiedFiles: number;
    tree: string;
    counts: {
      files: number;
      groups: number;
      includes: number;
      limited: number;
      rules: number;
    };
  };
};
export type Sources = {
  serverTime?: number;
  pending?: { state: string; error: string };
  items: Source[];
  admin: boolean;
  write: boolean;
  manage: boolean;
  merged: boolean;
  groups: string[];
};
export type FileRow = {
  format?: string;
  path: string;
  name: string;
  kind: string;
  entries: number;
  reason: string;
  sha256: string;
  shadowrocket: boolean;
};
export type Binding = {
  path: string;
  target: string;
  enabled: boolean;
  pin?: string;
};
export type Custom = {
  type: string;
  value: string;
  enabled: boolean;
  target: string;
  id: string;
};
export type Definition = {
  code: string;
  target: string;
  enabled: boolean;
  path: string;
  members: string[];
  extra: string[];
  select: string[];
};
export type Policy = {
  order: string[];
  reject: string[];
  direct: string[];
  early: string[];
  excluded: string[];
};
export type Health = {
  restrictedInputs?: {
    source: number;
    alias: string;
    input: string;
    reason: string;
    local?: boolean;
    localInput?: string;
  }[];
  pendingSources?: number[] | null;
  widened?: number;
  templateOnly?: boolean;
  selectSubscription?: boolean;
  enabled?: boolean;
  pendingReview?: number;
  groupErrors?: number;
  groupCount?: number;
  depth?: number;
  structureValid?: boolean;
  authorized?: boolean;
  access?: "denied" | "unavailable" | "unbound" | "verified";
  unresolved?: number;
  needsReview?: boolean;
  warnings?: number;
  state: "blocked" | "limited" | "ready" | "restricted" | "pending";
  blocking: number;
  excluded: number;
  converted: number;
  terminal: number;
  formats: string[];
  deviceUnverified: boolean;
  mergedOnly?: boolean;
};
export type Extra =
  string | { sourceId: number; path: string; pin?: string; inline?: boolean };
export function newKey() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export type Spec = {
  node_group_ids?: number[];
  distribution?: {
    terminalSet: string;
    profile: NonNullable<Spec["profile"]>;
    dns: string[];
    aliases: Record<string, string>;
    extra: Record<string, Extra>;
    combine?: Record<string, Exclude<Extra, string>[]>;
    selectSubscription?: boolean;
    noResolve: string[];
    addresses: Record<string, string[]>;
  };
  moduleExceptions?: string[];
  proxyGroups?: import("./groups/schema").Group[];
  groupDefaults?: import("./groups/schema").Probe;
  groupSubscription?: number | null;
  accepted?: string;
  importReceipt?: string;
  profile?: {
    omit?: Record<string, string[]>;
    ads: string;
    earlyCode: string;
    directConditions: string[];
    rejectConditions: string[];
    exceptions: { target: string; condition: string }[];
    guards: { target: string; condition: string }[];
    bypass: { target: string; condition: string }[];
    before: { target: string; condition: string }[];
    after: { target: string; condition: string }[];
    source: string;
    revision: string;
    license: string;
    digest: string;
    defaults: Record<string, string>;
  };
  variants?: boolean;
  policy?: Policy;
  definitions?: Definition[];
  projectSource?: number | null;
  telemetry?: boolean;
  terminalCoverage?: boolean;
  template?: boolean;
  client: Client;
  mode: string;
  adBlock: boolean;
  sniff: boolean;
  rejectQuic: boolean;
  rules: Custom[];
  additions: Custom[];
  sources: { id: number; items: Binding[] }[];
  targets: Record<string, string>;
  terminal: string;
  decisions: Record<string, string>;
  resolutions: string;
  conversions: Record<string, string>;
};
export type Plan = {
  health?: Health;
  id: number;
  revision: number;
  name: string;
  group: string;
  enabled: boolean;
  spec: Spec;
  conflicts: number[];
};
export type Share = {
  health?: Health;
  id: number;
  name: string;
  revision: number;
  plan: number;
  group: string;
  client: Client;
  kind: string;
  enabled: boolean;
  expires: number;
  format: string;
  subscription?: number;
  state: string;
  canEdit: boolean;
};
export type Part = {
  choice: string;
  index: number;
  source: number;
  name: string;
  path: string;
  target: string;
  version: string;
  commit: string;
  original: number;
  effective: number;
};
type Restriction = { id: string; path: string; condition: string };
export type Preview = {
  canSave?: boolean;
  groupProof?: string;
  groupPreview?: string;
  groupResolution?: import("./groups/schema").Layout;
  health?: Health;
  reviewProof?: string;
  deliveryProof?: string;
  policy?: {
    rules: string[];
    sets: { name: string; path: string; count: number }[];
  };
  variants?: { path: string; before: number; after: number }[];
  adaptations?: {
    excluded: Restriction[];
    pending: Restriction[];
    replacements: (Restriction & { replacement: string })[];
    obsolete: number;
    terminal: number;
    expanded: number;
    reviewed: number;
    covered: number;
  };
  raw?: number;
  obsolete?: string[];
  valid: boolean;
  versions: unknown[];
  revision: number;
  errors: { index: number; reason: string; condition?: string }[];
  parts: Part[];
  trace: {
    condition: string;
    target: string;
    reason: string;
    origins: number[];
    winner: number;
  }[];
  conflicts: {
    condition: string;
    origins: number[];
    targets: string[];
    winner: number;
    resolved: boolean;
  }[];
  proof: string;
  unresolved: number;
  effective: number;
  duplicates: number;
  unsupported: number;
  original: number;
  terminal: string;
  domain: boolean;
  preview?: string;
  format?: string;
};
export type EventRow = {
  id: number;
  at: number;
  actor: string;
  version: string;
  sha: string;
  prior: string;
  rollback: boolean;
  state: string;
  details: Record<string, number>;
};
export type Store = {
  canOpenSubscriptions: boolean;
  epoch?: number;
  sources: Sources;
  plans: Plan[];
  links: Share[];
  reload: () => void;
};
export type Tab = "plans" | "catalog" | "links" | "history";
export const clientName = (key: string) =>
  key === "mihomo" ? "Mihomo / Clash Meta" : "Shadowrocket";
export const when = (value: number) =>
  value ? new Date(value * 1000).toLocaleString() : txt("暂无记录", "Not yet");
export const n = (v: number) => v.toLocaleString();
export const labels: Record<string, string> = {
  Default: txt("默认代理", "Default proxy"),
  AI: "AI",
  Media: txt("影音社交", "Media & social"),
  PreferDirect: txt("优先直连", "Prefer direct"),
  Finance: txt("金融代理", "Finance"),
  Final: txt("兜底", "Catch-all"),
  DIRECT: txt("直连", "Direct"),
  REJECT: txt("拒绝", "Reject"),
  PASS: txt("继续匹配", "Continue matching"),
  PROXY: txt("客户端代理", "Client proxy"),
  Advertising: txt("广告拦截", "Ad blocking"),
  HK: txt("香港", "Hong Kong"),
  TW: txt("台湾", "Taiwan"),
  JP: txt("日本", "Japan"),
  KR: txt("韩国", "Korea"),
  SG: txt("新加坡", "Singapore"),
  US: txt("美国", "US"),
  All: txt("全部节点", "All nodes"),
  Other: txt("其他地区", "Other regions"),
};
export const policies = ["Default", "AI", "Media", "Final"];
export const planPolicies = (spec: Spec) =>
  [
    ...new Set([
      ...policies,
      ...Object.keys(spec.targets),
      spec.terminal,
      ...spec.sources.flatMap((s) => s.items.map((i) => i.target)),
      ...(spec.definitions || []).map((d) => d.target),
      ...spec.rules.map((r) => r.target),
      ...spec.additions.map((r) => r.target),
      ...Object.keys(spec.profile?.defaults ?? {}),
    ]),
  ].filter((k) => k !== "Advertising" && !exits.includes(k));
export const exits = [
  "DIRECT",
  "REJECT",
  "All",
  "HK",
  "TW",
  "JP",
  "SG",
  "KR",
  "US",
  "Other",
];
export const groups = [...policies, ...exits];
export const defaultTarget = (key: string, spec: Spec) =>
  spec.profile?.defaults?.[key] ?? (key === "Default" ? "All" : "Default");
export const periods = [0, 6, 12, 24];
export const period = (h: number) =>
  h
    ? txt("每 " + h + " 小时", "Every " + h + " h")
    : txt("仅手动", "Manual only");
export const formatName = (f: string) =>
  (
    ({
      yaml: txt("Mihomo 完整 YAML", "Complete Mihomo YAML"),
      conf: txt("Shadowrocket 完整 CONF", "Complete Shadowrocket CONF"),
      classical: txt("通用规则集 · YAML", "Classical rule provider · YAML"),
      domain: txt("DNS 域名集 · YAML", "DNS domains only · YAML"),
      list: "Shadowrocket RULE-SET · LIST",
      module: txt("广告拦截模块 · sgmodule", "Ad blocking · sgmodule"),
    }) as Record<string, string>
  )[f] || txt("格式受限", "Unsupported format");
export function issueText(reason: string) {
  const messages: Record<string, string> = {
    rate_limited: txt(
      "上游限流，请等到指定时间再同步。",
      "Upstream rate limit. Wait until the retry time.",
    ),
    upstream_forbidden: txt(
      "上游拒绝访问，请核对公开访问权限。",
      "Upstream access denied. Check public access.",
    ),
    source_blocked: txt(
      "此仓库不在允许的公开来源内。",
      "This repository is not on the approved list.",
    ),
    empty_bound_input: txt(
      "新版缺少已引用的集合或内容为空。已保留原版本，请核对上游文件或改绑。",
      "A referenced input is missing or empty. The current version was kept. Check the source or change the binding.",
    ),
    invalid_source: txt(
      "目录、引用、摘要或规则格式未通过校验。",
      "Check the file tree, references, hashes and rule syntax.",
    ),
    unavailable: txt(
      "来源暂时不可用，请检查仓库与版本。",
      "Source unavailable. Check the repository and revision.",
    ),
    "unverified-domain-regex": txt(
      "含未核准域名正则，无法直接输出小火箭 LIST。",
      "Unverified domain regex prevents a direct Shadowrocket LIST export.",
    ),
    "terminal requires merged config": txt(
      "终结规则仅在完整配置内生效，不能导出独立列表。",
      "A final route only exists in a full configuration. This plan cannot export a standalone list.",
    ),
    "policy order changed": txt(
      "组合顺序和启用的集合不一致。",
      "Check the order of enabled sets.",
    ),
    "missing transport role": txt(
      "拒绝与直连均需保留有效引用。",
      "Keep at least one active set in each UDP branch.",
    ),
    "review exclusions again": txt(
      "来源或条件已更新，请清除排除项并重新审核。",
      "Clear and review exclusions after an input change.",
    ),
    "missing ad source": txt(
      "项目筛选需要已验证的 MetaCubeX 广告集合。",
      "Project filtering requires the verified MetaCubeX ad set.",
    ),
    "empty policy set": txt(
      "组合中的集合不应为空。",
      "Each set in the policy must contain conditions.",
    ),
    "confirm routing changes": txt(
      "请核对流量变化并重新确认。",
      "Review and confirm the routing changes.",
    ),
    "unsafe conversion": txt(
      "只能选择被原正则覆盖的精确域名。",
      "Choose an exact domain matched by the original expression.",
    ),
    permission_denied: txt(
      "同步时授权已撤销，保留旧版本。",
      "Permission revoked during sync. Previous version kept.",
    ),
    "missing signing key": txt(
      "服务端尚未配置签名密钥。",
      "Configure the signing key on the server.",
    ),
    "import template to review": txt(
      "旧方案需重新导入模板并审核。",
      "Reimport and review this legacy template.",
    ),
    "project selection changed": txt(
      "项目引用的条件已变化，请检查所选条目。",
      "A selected project condition has changed. Review the source.",
    ),
    "format not supported for selected rules": txt(
      "当前规则不符合此格式，请更换格式或调整方案。",
      "Choose a compatible format or adjust the plan.",
    ),
    "no eligible nodes": txt(
      "订阅不可用或没有授权节点。",
      "No eligible subscription or nodes.",
    ),
    "source disabled or unavailable": txt(
      "引用的来源已停用或缺少版本。",
      "A referenced source is disabled or has no active version.",
    ),
    missing: txt(
      "原始路径已移除，请重新选择。",
      "The original file was removed. Choose another.",
    ),
    changed: txt(
      "固定内容已变化，请检查新版本。",
      "Pinned content changed. Review the new version.",
    ),
    expired: txt("操作已过期，请重试。", "The operation expired. Try again."),
    timeout: txt("来源响应超时。", "The source timed out."),
  };
  return (
    messages[reason] ||
    txt(
      "请检查配置、权限和当前版本后重试。",
      "Check the configuration, permissions and active version, then retry.",
    )
  );
}
export function errorText(e: unknown) {
  const x = e as { status?: number; message?: string };
  if (x.status === 429 && x.message === "rate_limited")
    return issueText(x.message);
  if (x.status === 429)
    return txt("校验繁忙，请稍后重试。", "Routing is busy. Retry shortly.");
  if (x.status === 503)
    return txt(
      "服务暂不可用，请稍后重试。",
      "Service unavailable. Retry later.",
    );
  if (x.status === 403)
    return txt(
      "无权访问此业务组或来源。",
      "This group or source is outside your access.",
    );
  if (x.status === 409)
    return txt(
      "版本或引用已变化，请刷新数据并重新确认。",
      "The version or references changed. Refresh and confirm again.",
    );
  return issueText(x.message ?? "");
}
