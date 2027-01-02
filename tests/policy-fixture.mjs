import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { call } from "./console-browser.mjs";
assert(process.env.LAB_DB?.startsWith("hub-lab-layer-p1-"));
const defaults = await call("/routing/plans");
const group = (id, ...members) => ({
  id,
  name: id,
  type: "select",
  probe: {},
  members,
});
export const child = (groupId) => ({ kind: "group", groupId });
const reject = { kind: "builtin", value: "REJECT" };
export async function copy(client) {
  const { group: team, spec } = structuredClone(
    defaults.find((x) => x.spec.client === client && x.spec.proxyGroups),
  );
  const groups = spec.proxyGroups;
  const ad = groups.find((x) => x.id === "AdChoice");
  if (ad) ad.members = [reject, { kind: "builtin", value: "PASS" }];
  groups.push(
    group("Unbound", child("Default")),
    group("Single", child("AI")),
    group("Trap", child("AI"), reject),
  );
  for (let i = 0; i < 8; i++)
    groups.push(group("Chain" + i, i ? child("Chain" + (i - 1)) : reject));
  spec.rules.push({
    id: "historical",
    type: "DOMAIN",
    value: "history.invalid",
    target: "AI",
    enabled: false,
  });
  spec.additions.push({
    id: "optional",
    type: "DOMAIN",
    value: "optional.invalid",
    target: "AI",
    enabled: true,
  });
  const candidate = {
    spec,
    group: team,
    name: "Policy " + randomUUID().slice(0, 8),
  };
  const check = await call("/routing/preview", { ...candidate, kind: "plan" });
  assert(check.valid);
  return call("/routing/plans", {
    ...candidate,
    versions: check.versions,
    groupProof: check.groupProof,
  });
}

export async function multiSource() {
  const p = await copy("mihomo"),
    { spec: s } = p;
  // First save a valid baseline without a Default ID. A legacy policy can be
  // held for import as a draft, but cannot be released without full review.
  const moving = s.proxyGroups.find((g) => g.id === "Default");
  moving.id = "Landing";
  for (const g of s.proxyGroups)
    for (const m of g.members)
      if (m.groupId === "Default") m.groupId = "Landing";
  const profile = s.distribution.profile;
  for (const r of [
    ...s.sources.flatMap((x) => x.items),
    ...profile.guards,
    ...profile.exceptions,
    ...profile.bypass,
    ...profile.before,
    ...profile.after,
  ])
    if (r.target === "Default") r.target = "Landing";
  s.proxyGroups.push({
    id: "Archived",
    name: "Archived",
    type: "select",
    members: [{ kind: "group", groupId: "Landing" }],
  });
  // Use a new plan to preserve protected identities on creation.
  const candidate = {
    group: p.group,
    name: "History " + randomUUID().slice(0, 8),
    spec: s,
  };
  const check = await call("/routing/preview", { ...candidate, kind: "plan" });
  assert(check.valid);
  const item = await call("/routing/plans", {
    ...candidate,
    versions: check.versions,
  });
  const spec = item.spec;
  spec.proxyGroups = spec.proxyGroups.map((g) => ({
    id: g.id,
    name: g.name,
    type: "select",
    members: [{ kind: "builtin", value: "REJECT" }],
  }));
  spec.sources = [
    {
      id: spec.sources[0].id,
      items: [{ path: "telegram", target: "Landing", enabled: true }],
    },
    {
      id: spec.sources[1].id,
      items: [
        {
          path: "accelerated-domains.china.conf",
          target: "Landing",
          enabled: true,
        },
        { path: "telegram", target: "Archived", enabled: false },
      ],
    },
  ];
  spec.policy = {
    order: ["accelerated-domains.china.conf", "telegram"],
    direct: [],
    reject: [],
    early: [],
  };
  spec.rules = [];
  spec.additions = [];
  spec.terminal = "Landing";
  delete spec.distribution;

  return item;
}
