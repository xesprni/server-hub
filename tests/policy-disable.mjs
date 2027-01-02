import test from "node:test";
import assert from "node:assert/strict";
import {
  inspect,
  references,
  toggleSpec,
  layers,
} from "../console/src/routing/studio/impact/references.ts";
import { project } from "../console/src/routing/studio/impact/plan.ts";

const child = (groupId) => ({ kind: "group", groupId });
const exit = (value) => ({ kind: "builtin", value });
const group = (id, ...members) => ({
  id,
  name: id,
  type: "select",
  probe: {},
  members,
});
const selected = group("Selected", exit("DIRECT"));
const fallback = group("Default", exit("REJECT"));
const extra = group("Extra", child("Default"));
const off = { ...group("Off", exit("DIRECT")), disabled: true };
function fixture(...groups) {
  return {
    client: "mihomo",
    proxyGroups: [selected, fallback, extra, off, ...groups],
    terminal: "Default",
    sources: [],
    rules: [],
    additions: [],
    targets: {},
  };
}
function review(s, layout) {
  return inspect(s, s.proxyGroups, s.proxyGroups[0], references(s), layout);
}
const errors = (p) => p.blockingErrors.map((e) => e.code);
const custom = {
  target: "Selected",
  enabled: true,
  id: "first",
  type: "DOMAIN",
  value: "one.example",
};
test("four states, including final-only, parent-only and historical-only references", () => {
  const s = fixture();
  assert.equal(review(s).state, "free");
  const next = toggleSpec(review(s));
  assert.equal(review(next).state, "off");
  assert.equal(review(toggleSpec(review(next))).state, "free");
  assert.equal(review({ ...s, terminal: "Selected" }).state, "review");
  assert.equal(
    review(fixture(group("Parent", child("Selected")))).state,
    "review",
  );
  assert.equal(
    review({ ...s, rules: [{ ...custom, enabled: false }] }).state,
    "review",
  );
  const last = review({
    ...s,
    proxyGroups: [selected, off],
    terminal: "Selected",
  });
  assert.equal(last.state, "last");
  assert(errors(project(last, {})).includes("last-enabled-group"));
});
for (const origin of ["profile", "distribution"]) {
  test(
    origin +
      " redirects every layer without mutating the original, losing flags or enabling history",
    () => {
      const s = fixture();
      const profile = Object.fromEntries(
        layers.map((layer) => [
          layer,
          [{ condition: "DOMAIN,one.example", target: "Selected", udp: true }],
        ]),
      );
      if (origin === "profile") s.profile = profile;
      else s.distribution = { profile, aliases: { same: "service-test" } };
      s.rules = [custom];
      s.additions = [{ ...custom, id: "other", enabled: false }];
      s.definitions = [{ code: "test", target: "Selected", enabled: false }];
      s.sources = [1, 2].map((id) => ({
        id,
        items: [{ path: "same", target: "Selected", enabled: id === 1 }],
      }));
      const snapshot = structuredClone(s);
      const info = review(s);
      assert.deepEqual(
        [info.active, info.disabled, info.rules.length],
        [7, 3, 10],
      );
      const p = project(info, {
        rules: "Default",
        individual: { "1:same": "Extra", "rules:first": null },
      });
      assert.deepEqual(errors(p), []);
      assert.equal(p.spec.rules.length, 0);
      assert.equal(p.spec.additions[0].enabled, false);
      assert.equal(p.spec.sources[0].items[0].target, "Extra");
      assert.equal(p.spec.sources[1].items[0].target, "Default");
      assert.equal(p.spec.sources[1].items[0].enabled, false);
      assert.equal(
        (p.spec.profile || p.spec.distribution.profile).before[0].udp,
        true,
      );
      assert.equal(review(p.spec).count, 0);
      assert.equal(p.spec.proxyGroups[0].disabled, true);
      assert.deepEqual(s, snapshot);
      for (const key of ["1:same", "definition:test", "exceptions:0"])
        assert.deepEqual(
          errors(project(info, { individual: { [key]: null } })),
          ["rule-required"],
        );
    },
  );
}
test("invalid, disabled and self targets cannot be selected, no default to a special exit", () => {
  const s = fixture();
  s.proxyGroups = [selected, off];
  s.rules = [custom];
  s.proxyGroups.push(group("Pool", exit("DIRECT")));
  const info = review(s);
  assert.equal(project(info, {}).batch, "");
  for (const rules of ["Off", "Selected", "", "Missing"])
    assert(errors(project(info, { rules })).includes("rule-required"));
  assert.deepEqual(errors(project(info, { rules: "DIRECT" })), [
    "confirm-direct",
  ]);
  assert.deepEqual(
    errors(project(info, { rules: "DIRECT", confirmed: true })),
    [],
  );
  assert.deepEqual(errors(project(info, { rules: "REJECT" })), []);
});
for (const client of ["mihomo", "shadowrocket"]) {
  test(
    client +
      " explicit final selection owns the linked tail even in per-row mode",
    () => {
      const s = fixture();
      s.client = client;
      s.terminal = "Selected";
      s.rules = [custom];
      s.policy = { order: ["tail"] };
      s.distribution = {
        terminalSet: client === "mihomo" ? "" : "tail",
        aliases: { tail: "exit" },
        profile: {},
      };
      s.sources = [
        { id: 1, items: [{ path: "tail", target: "Selected", enabled: true }] },
      ];
      const i = review(s);
      assert.deepEqual(errors(project(i, {})), ["final-required"]);
      const p = project(i, {
        final: "Extra",
        individual: { "1:tail": "REJECT" },
      });
      assert.equal(p.spec.terminal, "Extra");
      assert.equal(p.spec.sources[0].items[0].target, "Extra");
      assert.equal(p.spec.rules[0].target, "Extra");
      assert.deepEqual(errors(project(i, { final: "DIRECT" })), [
        "confirm-direct",
      ]);
      assert.equal(
        project(i, { final: "DIRECT", confirmed: true }).batch,
        "Default",
      );
    },
  );
}
test("PASS is specific to the Mihomo ad selector and preserves all other members and routes", () => {
  const s = fixture();
  s.proxyGroups[0] = group(
    "AdChoice",
    exit("REJECT"),
    exit("PASS"),
    child("Extra"),
  );
  s.rules = [{ ...custom, target: "AdChoice" }];
  assert.equal(review(s).ad, true);
  assert.equal(review({ ...s, client: "shadowrocket" }).ad, false);
  assert.equal(review(fixture()).ad, false);
  const pass = toggleSpec(review(s), true);
  assert.equal(review(pass).pass, true);
  assert.deepEqual(pass.proxyGroups[0].members, [
    exit("PASS"),
    exit("REJECT"),
    child("Extra"),
  ]);
  assert.equal(pass.rules, s.rules);
});
test("replace at highest existing position and respect independent parent overrides", () => {
  const i = review(
    fixture(
      group("First", child("Selected"), exit("REJECT"), child("Default")),
      group("Second", child("Default"), exit("DIRECT"), child("Selected")),
      group("Third", child("Selected"), child("Extra")),
    ),
  );
  const p = project(i, { overrides: { Third: null } });
  assert.deepEqual(errors(p), []);
  assert.deepEqual(
    p.parentUpdates.map((x) => x.deduplicated),
    [true, true, false],
  );
  assert.deepEqual(
    p.parentUpdates.map((x) => x.members),
    [
      [child("Default"), exit("REJECT")],
      [child("Default"), exit("DIRECT")],
      [child("Extra")],
    ],
  );
  assert.deepEqual(
    p.parentUpdates.map((x) => x.wasFirstChoice),
    [true, false, true],
  );
});
test("removal detects empty groups, disabled parents and promoted REJECT, including unmatched filters", () => {
  const filter = { kind: "filter" };
  const s = fixture(
    group("A", child("Selected")),
    group("B", child("Selected"), exit("REJECT")),
    { ...group("C", child("Selected")), disabled: true },
    group("D", filter, child("Selected"), exit("REJECT")),
    group("E", exit("REJECT"), child("Selected")),
  );
  const info = review(s, {
    errors: [],
    groups: [{ id: "D", members: [{ matched: 0 }] }],
  });
  const p = project(info, { parents: null });
  assert.deepEqual(errors(p), [
    "empty-group",
    "reject-becomes-primary",
    "empty-group",
    "reject-becomes-primary",
  ]);
  assert.deepEqual(
    p.blockingErrors.map((x) => x.group),
    ["A", "B", "C", "D"],
  );
});
test("full graph includes disabled roots, depth 8 passes, depth 9 fails and cycles cannot be saved", () => {
  const chain = Array.from({ length: 7 }, (_, i) =>
    group("Link" + i, i ? child("Link" + (i - 1)) : exit("DIRECT")),
  );
  const parent = group("Parent", child("Selected"));
  const i = review(
    fixture(...chain, parent, {
      ...group("Ancestor", child("Parent")),
      disabled: true,
    }),
  );
  assert.deepEqual(errors(project(i, { parents: "Link5" })), []);
  const deep = project(i, { parents: "Link6" });
  assert.deepEqual(errors(deep), ["depth-exceeded"]);
  assert.equal(deep.blockingErrors[0].group, "Parent");
  assert.deepEqual(errors(project(i, { parents: "Parent" })), ["cycle"]);
  assert.deepEqual(
    errors(
      project(review(fixture(parent, group("Loop", child("Parent")))), {
        parents: "Loop",
      }),
    ),
    ["cycle"],
  );
});
