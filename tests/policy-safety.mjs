import test from "node:test";
import assert from "node:assert/strict";
import {
  inspect,
  references,
  directImpact,
} from "../console/src/routing/studio/impact/references.ts";
import { project } from "../console/src/routing/studio/impact/plan.ts";
import {
  blockReason,
  canUndo,
  liveCounts,
} from "../console/src/routing/studio/impact/scope.ts";

const child = (groupId) => ({ kind: "group", groupId });
const direct = { kind: "builtin", value: "DIRECT" },
  reject = { kind: "builtin", value: "REJECT" };
const group = (id, ...members) => ({ id, name: id, type: "select", members });
function sample(...others) {
  return {
    client: "mihomo",
    proxyGroups: [group("Kid", direct), group("Landing", direct), ...others],
    rules: [],
    additions: [],
    terminal: "Landing",
    targets: {},
    sources: [],
  };
}
const review = (s, layout, index = 0) =>
  inspect(s, s.proxyGroups, s.proxyGroups[index], references(s), layout);
const codes = (r) => r.blockingErrors.map((e) => e.code);

test("unsaved plans, stale baselines and readers cannot make policy writes", () => {
  assert.match(blockReason(true, true, true), /请先保存/);
  assert.match(blockReason(true, false, false), /版本/);
  assert.match(blockReason(false, false, true), /无权/);
  assert.equal(blockReason(true, false, true), "");
  const after = sample(),
    receipt = { after, revision: 3 };
  assert(canUndo(after, 3, receipt));
  assert(!canUndo(after, 4, receipt));
  assert(!canUndo({ ...after }, 3, receipt));
});
test("different source, same path: inactive destination is editable, only the real terminal stays linked", () => {
  const s = sample();
  s.policy = { order: ["tail"] };
  s.sources = [
    { id: 1, items: [{ path: "tail", target: "Landing", enabled: true }] },
    { id: 2, items: [{ path: "tail", target: "Kid", enabled: false }] },
  ];
  const info = review(s);
  assert.equal(info.rules[0].linked, false);
  assert.deepEqual(codes(project(info, {})), ["rule-required"]);
  const next = project(info, { rules: "Landing" });
  assert.deepEqual(codes(next), []);
  assert.deepEqual(next.spec.sources[0], s.sources[0]);
  assert.deepEqual(next.spec.sources[1].items, [
    { path: "tail", target: "Landing", enabled: false },
  ]);
  const real = project(review(s, undefined, 1), { final: "Kid" });
  assert.equal(real.spec.terminal, "Kid");
  assert.equal(real.spec.sources[0].items[0].target, "Kid");
  const inconsistent = { ...info, rules: [{ ...info.rules[0], linked: true }] };
  assert.deepEqual(codes(project(inconsistent, {})), ["rule-required"]);
});
test("profile is authoritative for discovery, identity and redirect; names alone never identify an ad selector", () => {
  const s = sample();
  s.proxyGroups[0].name = "广告拦截";
  assert.equal(review(s).ad, false);
  s.proxyGroups[0].name = "Renamed";
  s.profile = {
    ads: "ads",
    before: [{ target: "Kid", condition: "DOMAIN,active.example" }],
  };
  s.distribution = {
    profile: {
      ads: "other",
      before: [{ target: "Kid", condition: "DOMAIN,other.example" }],
    },
    aliases: {},
  };
  s.sources = [
    { id: 1, items: [{ path: "ads", target: "Kid", enabled: true }] },
  ];
  const i = review(s);
  assert(i.ad);
  assert(i.rules.some((r) => r.label.includes("active.example")));
  assert(!i.rules.some((r) => r.label.includes("other.example")));
  const next = project(i, { rules: "Landing" }).spec;
  assert.equal(next.profile.before[0].target, "Landing");
  assert.deepEqual(next.distribution, s.distribution);
  assert(!review({ ...s, client: "shadowrocket" }).ad);
});
test("empty includeAll and disabled parents with unmatched leading members block before submit", () => {
  const s = sample(
    { ...group("Empty", child("Kid")), includeAll: true },
    {
      ...group("Inactive", { kind: "filter" }, child("Kid"), reject),
      disabled: true,
    },
  );
  const i = review(s, {
    errors: [],
    groups: [],
    matchedMembers: { Inactive: [0, 1, 1] },
  });
  assert.deepEqual(codes(project(i, { parents: null })), [
    "empty-group",
    "reject-becomes-primary",
  ]);
  assert.deepEqual(codes(project(i, { parents: "Landing" })), []);
});
test("parent DIRECT promotion requires explicit consent on both draft and advanced save", () => {
  const s = sample(group("Parent", child("Kid"), direct));
  const info = review(s);
  const draft = project(info, { parents: null });
  assert.deepEqual(codes(draft), ["confirm-direct"]);
  assert.equal(draft.directParents, 1);
  assert.deepEqual(
    codes(project(info, { parents: null, confirmed: true })),
    [],
  );
  assert(directImpact(s, draft.spec));
  assert(
    directImpact(s, {
      ...draft.spec,
      proxyGroups: draft.spec.proxyGroups.slice(1),
    }),
  );
  assert(!directImpact(s, s));
});
test("coverage counts distinct online nodes across shared children without stale values or cycle recursion", () => {
  const s = sample();
  const rows = [
    { id: "Kid", ordered: ["Landing", "A-1"] },
    { id: "Landing", ordered: ["Kid", "A-1", "B-2"] },
  ];
  const nodes = [
    { id: 1, name: "A", online: true },
    { id: 2, name: "B", online: false },
  ];
  assert.deepEqual(
    [...liveCounts(s.proxyGroups, rows, nodes).values()],
    [1, 1],
  );
  assert.deepEqual(
    [
      ...liveCounts(
        s.proxyGroups,
        rows,
        nodes.map((n) => ({ ...n, online: true })),
      ).values(),
    ],
    [2, 2],
  );
  assert.deepEqual([...liveCounts(s.proxyGroups, [], nodes).values()], [0, 0]);
});
