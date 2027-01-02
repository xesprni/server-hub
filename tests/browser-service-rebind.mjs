// Only an isolated shop using the local signed fixture/three rules.
// Keep the real customer capability and the downloaded configuration in memory.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { buyer } from "./service-fixture.mjs";
import {
  hub,
  site,
  admin,
  open,
  call,
  button,
  launch,
} from "./console-browser.mjs";
import { portal, watch, fill } from "./portal-browser.mjs";

assert(
  process.env.TEST_SHOP === "disposable" &&
    process.env.LAB_DB.startsWith("hub-lab-layer-p1-"),
);
const browser = await launch();
async function purchase() {
  const {
    p,
    ids: [id],
  } = await buyer(browser, "zh-CN", false);
  await p.goto(portal + "/services/" + id);
  await p.locator("[data-reveal]").click();
  const url = await p.locator(".protected-address bdi").innerText();
  assert(url.startsWith(hub + "/routing/download/"));
  return { p, url, id };
}
async function download(url, expected) {
  const r = await fetch(url, { redirect: "error" });
  assert.equal(r.status, 200);
  assert((await r.text()).includes(expected));
}
async function confirmRoute(group) {
  const source = (await call("/routing/sources")).items.find(
    (x) => x.origin.repo === "fixture/three",
  );
  const draft = await call("/routing/sources/validate", {
    group,
    origin: source.origin,
    name: "Renewal",
    intervalHours: 0,
  });
  for (let n = 0; n < 100; n++) {
    const item = await call("/routing/validation/" + draft.id);
    if (item.state !== "syncing") break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const current = await call("/routing/sources", { validation: draft.id });
  const value = {
    name: "Reconfirmed",
    group,
    enabled: true,
    spec: {
      mode: "manual",
      client: "mihomo",
      terminal: "Final",
      sources: [
        {
          id: current.id,
          items: [{ path: "same.list", target: "DIRECT", enabled: true }],
        },
      ],
      rules: [],
    },
  };
  const report = await call("/routing/preview", { ...value, kind: "plan" });
  assert(report.valid);
  return call("/routing/plans", { ...value, versions: report.versions });
}
try {
  const first = await purchase();
  const product = (await call("/commerce/products")).items.find(
    (r) => r.product.routing_id,
  );
  const source = (await call("/api/node-groups")).items.find(
    (g) => g.slug === product.product.group_code,
  );
  const node = source.members[0];
  await download(first.url, node.name + "-" + node.id);
  const make = async (name) =>
    (await call("/subscriptions", { name, nodes: [node.id] })).id;
  const [a, b] = await Promise.all([make("Desk A"), make("Desk B")]);
  execFileSync("python3", ["tests/group_ack_fixture.py", String(node.id)], {
    stdio: "pipe",
  });
  const ready = async (id) =>
    (await call("/api/subscriptions/" + id)).nodes_readiness.find(
      (n) => n.id === node.id,
    )?.reason === "ready";
  const synced = async () =>
    (
      await (
        await first.p.request.get(
          portal + "/api/services/" + first.id + "/usage",
        )
      ).json()
    ).synced;
  assert((await ready(a)) && (await ready(b)) && (await synced()));
  const p = await open(browser, admin, "/subscriptions/" + a);
  const check = watch(p);
  await button(p, "重试同步").click();
  await button(p, "已请求同步").waitFor();
  assert(await button(p, "已请求同步").isDisabled());
  assert(!(await ready(a)) && (await ready(b)) && (await synced()));
  console.log(
    "PASS resync pending on A only; B and a real portal customer retain their proofs",
  );

  const replacement = await call("/nodes", {
    name: "JP-Moved",
    address: "192.0.2.177",
    port: 32901,
    grp: "newphysical",
  });
  const dest = await call("/api/node-groups", {
    name: "Alternate",
    slug: "replacement",
    member_ids: [replacement.id],
  });
  await p.goto(site + "/nodes?tab=groups");
  const card = p.locator("article.nx-card").filter({ hasText: source.name });
  await button(card, "删除").click();
  const dialog = p.getByRole("dialog");
  await dialog.getByText(/重新确认分流方案/).waitFor();
  await dialog
    .getByLabel("替代分组", { exact: true })
    .selectOption(String(dest.id));
  await button(dialog, "迁移并删除").click();
  await dialog.waitFor({ state: "detached" });
  await download(first.url, "JP-Moved-" + replacement.id);
  const changed = (await call("/commerce/products")).items.find(
    (x) => x.id === product.id,
  );
  assert(
    !changed.listed &&
      changed.product.routing_id === null &&
      changed.routing_revision === null,
  );
  const plan = await confirmRoute(dest.slug);
  await p.goto(site + "/commerce/plans?product=" + product.id);
  await dialog.getByText(/重新上架前请确认分流方案/).waitFor();
  await button(dialog, "编辑套餐").click();
  await dialog.locator('[name="plan"]').selectOption(String(plan.id));
  const save = async (text) => {
    await fill(dialog, "reason", "Routing review");
    await button(dialog, text).click();
    await dialog.waitFor({ state: "detached" });
  };
  await save("保存套餐");
  await p
    .locator("button.commerce-row")
    .filter({ hasText: changed.product.slug })
    .click();
  await button(dialog, "上架").click();
  await save("确认上架");
  const offers = (await call("/api/subscriptions/options")).offers;
  assert.equal(offers.length, 1);
  assert.equal(offers[0].plan, plan.id);
  const second = await purchase();
  await download(second.url, "JP-Moved-" + replacement.id);
  await download(first.url, "JP-Moved-" + replacement.id);
  check();
  console.log(
    "PASS real commercial group migration, rebind and republish, new order fulfillment, existing and new signed merged HTTP 200",
  );
} finally {
  await browser.close();
}
