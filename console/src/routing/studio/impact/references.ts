import type { Group, Layout, Member } from "../../groups/schema";
import type { Spec } from "../../model";

export const layers = [
  "guards",
  "exceptions",
  "bypass",
  "before",
  "after",
] as const;
type Ref = {
  key: string;
  label: string;
  target: string;
  enabled: boolean;
  optional?: boolean;
  linked?: boolean;
  supplemental?: boolean;
};

export function finalSet(s: Spec) {
  const last = s.policy?.order.at(-1),
    d = s.distribution;
  if (d?.terminalSet) return d.terminalSet;
  // Native Mihomo plans can have an empty terminalSet. Only link a tail
  // already serving the final route, never an unrelated custom rule.
  if (
    s.client === "mihomo" &&
    last &&
    s.sources.some((source) =>
      source.items.some((i) => i.path === last && i.target === s.terminal),
    )
  )
    return last;
}

// Keep identity independent of the displayed alias, predicate and target.
// In particular the same predicate can appear in several profile layers.
export function references(s: Spec): Ref[] {
  const refs: Ref[] = [],
    tail = finalSet(s);
  for (const key of ["rules", "additions"] as const)
    for (const r of s[key])
      refs.push({
        key: key + ":" + r.id,
        label: r.type + " " + r.value,
        enabled: r.enabled,
        target: r.target,
        optional: true,
      });
  for (const source of s.sources)
    for (const b of source.items)
      refs.push({
        key: source.id + ":" + b.path,
        label: "RULE-SET " + (s.distribution?.aliases[b.path] || b.path),
        target: b.target,
        enabled: b.enabled,
        linked: b.path === tail && b.target === s.terminal,
        supplemental: !!s.policy && !s.policy.order.includes(b.path),
      });
  for (const d of s.definitions || [])
    refs.push({
      key: "definition:" + d.code,
      label: "RULE-SET " + d.code,
      enabled: d.enabled,
      target: d.target,
      supplemental: true,
    });
  const profile = s.profile ?? s.distribution?.profile;
  for (const key of layers)
    profile?.[key]?.forEach((row, i) =>
      refs.push({
        key: key + ":" + i,
        label: row.condition.replace(",", " "),
        target: row.target,
        enabled: true,
        supplemental: true,
      }),
    );
  return refs;
}

export type RuleUpdate = Ref & { next: string | null };
export function redirect(s: Spec, updates: RuleUpdate[]) {
  const targets = new Map(updates.map((x) => [x.key, x.next]));
  const retarget = <T extends { target: string }>(key: string, row: T) => {
    const target = targets.get(key);
    return target ? { ...row, target } : row;
  };
  const next = {
    ...s,
    sources: s.sources.map((src) => ({
      ...src,
      items: src.items.map((row) => retarget(src.id + ":" + row.path, row)),
    })),
  };
  for (const key of ["rules", "additions"] as const)
    next[key] = s[key].flatMap((row) => {
      const id = key + ":" + row.id;
      return targets.get(id) === null ? [] : [retarget(id, row)];
    });
  if (s.definitions)
    next.definitions = s.definitions.map((row) =>
      retarget("definition:" + row.code, row),
    );
  const profile = s.profile ?? s.distribution?.profile;
  if (profile) {
    const output = { ...profile };
    for (const key of layers)
      if (profile[key])
        output[key] = profile[key].map((row, i) =>
          retarget(key + ":" + i, row),
        );
    if (s.profile) next.profile = output;
    else if (s.distribution)
      next.distribution = { ...s.distribution, profile: output };
  }
  return next;
}

export const isChild = (m: Member, id: string) =>
  m.kind === "group" && m.groupId === id;
export function first(parent: Group, members: Member[], layout?: Layout) {
  const resolved = layout?.groups.find((r) => r.id === parent.id)?.members;
  return members.find(
    (m) =>
      m.kind === "group" ||
      m.kind === "builtin" ||
      (layout?.matchedMembers?.[parent.id]?.[parent.members.indexOf(m)] ??
        resolved?.[parent.members.indexOf(m)]?.matched) !== 0,
  );
}
export function inspect(
  s: Spec,
  all: Group[],
  g: Group,
  refs: Ref[],
  layout?: Layout,
) {
  const rules = refs.filter((x) => x.target === g.id);
  const parents = all
    .filter((p) => p.members.some((m) => isChild(m, g.id)))
    .map((parent) => {
      const index = parent.members.findIndex((m) => isChild(m, g.id));
      const primary = first(parent, parent.members, layout);
      return {
        parent,
        index,
        primary,
        wasFirstChoice: index === 0 || (!!primary && isChild(primary, g.id)),
      };
    });
  const isFinal = s.terminal === g.id;
  const count = rules.length + parents.length + Number(isFinal);
  const state: "off" | "last" | "free" | "review" = g.disabled
    ? "off"
    : all.filter((x) => !x.disabled).length <= 1
      ? "last"
      : count
        ? "review"
        : "free";
  const active = rules.filter((r) => r.enabled).length,
    disabled = rules.length - active;
  const choices = all.filter(
    (x) =>
      x.id !== g.id &&
      !x.disabled &&
      !layout?.errors.some((e) => e.group === x.id),
  );
  const ad =
    s.client === "mihomo" &&
    (g.id === "AdChoice" ||
      s.sources.some((src) =>
        src.items.some(
          (b) =>
            b.target === g.id &&
            !!b.path &&
            b.path === (s.profile ?? s.distribution?.profile)?.ads,
        ),
      ));
  const top = g.members[0];
  return {
    s,
    g,
    all,
    layout,
    rules,
    active,
    disabled,
    parents,
    isFinal,
    count,
    state,
    choices,
    ad,
    pass: top?.kind === "builtin" && top.value === "PASS",
  };
}
export type Impact = ReturnType<typeof inspect>;

export function toggleSpec({ s, g, all }: Impact, pass = false): Spec {
  return {
    ...s,
    targets: {},
    proxyGroups: all.map((x) =>
      x !== g
        ? x
        : pass
          ? {
              ...g,
              type: "select",
              includeAll: false,
              probe: {},
              members: [
                { kind: "builtin", value: "PASS" },
                ...g.members.filter(
                  (m) => m.kind !== "builtin" || m.value !== "PASS",
                ),
              ],
            }
          : { ...g, disabled: !g.disabled },
    ),
  };
}

// The advanced editor writes a live plan directly. Confirm any possible
// change to DIRECT before submitting the exact previewed plan.
export function directImpact(old: Spec, next: Spec) {
  const current = new Map(
    next.proxyGroups?.filter((g) => !g.disabled).map((g) => [g.id, g]),
  );
  const retired = new Set(
    old.proxyGroups
      ?.filter((g) => !g.disabled && !current.has(g.id))
      .map((g) => g.id),
  );
  if (!retired.size) return false;
  if (retired.has(old.terminal) && next.terminal === "DIRECT") return true;
  const key = (r: Ref) =>
    r.optional ? r.key.replace(/^(rules|additions):/, "custom:") : r.key;
  const routes = new Map(references(next).map((r) => [key(r), r.target]));
  if (
    references(old).some(
      (r) => retired.has(r.target) && routes.get(key(r)) === "DIRECT",
    )
  )
    return true;
  return (
    old.proxyGroups?.some(
      (g) =>
        g.members.some((m) => m.kind === "group" && retired.has(m.groupId)) &&
        next.proxyGroups
          ?.find((n) => n.id === g.id)
          ?.members.some((m) => m.kind === "builtin" && m.value === "DIRECT"),
    ) ?? false
  );
}
