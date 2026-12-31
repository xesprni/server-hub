import assert from "node:assert/strict";
import {
  launch,
  site,
  admin,
  open,
  call,
  watch,
  button,
  input,
  fill,
  password,
} from "./portal-browser.mjs";
const { SELLER, HOSTED_GROUP, TEST_HUB: hub } = process.env;
assert(SELLER && HOSTED_GROUP);
const b = await launch();
const save = async (drawer, label) => {
  await fill(drawer, "reason", "Commercial review");
  await button(drawer, label).click();
  await drawer.waitFor({ state: "detached" });
};
try {
  // Run the same shell at a height where the previous lazy stylesheet changed the rail.
  for (const touch of [false, true]) {
    const p = await b.newPage({
      viewport: { width: 1440, height: 810 },
      locale: "zh-CN",
      hasTouch: touch,
      reducedMotion: "reduce",
    });
    const done = watch(p);
    await p.goto(site + "/roles");
    await fill(p, "key", admin);
    await p.locator(".gate .btn-primary").click();
    await p.locator(".workspace").waitFor();
    const heights = () =>
      p
        .locator(".rail-scroll .nav-item")
        .evaluateAll((links) =>
          links.map((n) => n.getBoundingClientRect().height),
        );
    const initial = await heights();
    assert.equal(
      await p
        .locator('.rail-scroll .nav-item:not([href*="commerce/channels"])')
        .count(),
      13,
    );
    assert.equal(initial.length, 14);
    if (touch) assert(initial.every((h) => h >= 40));
    await p.goto(site + "/commerce/plans");
    await p.locator(".commerce-plan-state svg").first().waitFor();
    assert.deepEqual(await heights(), initial);
    await p.goto(site + "/roles");
    await p.locator(".workspace").waitFor();
    assert.deepEqual(await heights(), initial);
    done();
    await p.close();
  }
  console.log(
    "PASS stable navigation before and after lazy commerce CSS, coarse targets and trailing affordance",
  );
  const operator = await open(b, SELLER, "/commerce/plans");
  const ops = watch(operator);
  assert.equal(await operator.locator('a[href="/hosts"]').count(), 0);
  await button(operator, "新增套餐").click();
  const drawer = operator.getByRole("dialog");
  const allowed = await input(drawer, "group")
    .locator("option")
    .evaluateAll((list) => list.map((o) => o.value).filter(Boolean));
  assert.deepEqual(allowed, [HOSTED_GROUP]);
  const slug = "hosted-" + password().slice(0, 8);
  for (const [name, value] of Object.entries({
    slug,
    quota_gb: "200",
    period_days: "30",
    mbps: "50",
    devices: "2",
    regions: "HKG",
    clients: "Mihomo",
    usd1: "2.31",
  }))
    await fill(drawer, name, value);
  for (const tag of ["en", "zh-CN"]) {
    await fill(drawer, tag + "-title", slug);
    await fill(drawer, tag + "-description", "Hosted");
  }
  await input(drawer, "group").selectOption(HOSTED_GROUP);
  await save(drawer, "保存套餐");
  const row = operator.locator(".commerce-row").filter({ hasText: slug });
  await row.click();
  await button(drawer, "编辑套餐").click();
  assert.equal(await input(drawer, "group").inputValue(), HOSTED_GROUP);
  await fill(drawer, "usd1", "3.21");
  let resume;
  const delayed = new Promise((resolve) => {
    resume = resolve;
  });
  await operator.route(
    hub + "/commerce/products",
    async (r) => {
      await delayed;
      await r.continue();
    },
    { times: 1 },
  );
  const pending = operator.waitForRequest(hub + "/commerce/products");
  await save(drawer, "保存套餐");
  await pending;
  assert.equal(
    await row.count(),
    0,
    "The previous product revision must not be clickable during reload",
  );
  resume();

  await row.getByText(/3\.21/).waitFor();
  await row.click();
  await button(drawer, "删除").click();
  await save(drawer, "确认删除");
  await operator.goto(site + "/hosts");
  await operator.getByRole("heading", { name: "无权访问此页面" }).waitFor();
  ops();
  await operator.close();
  console.log(
    "PASS commerce-only browser creates and edits a managed-host offer, host page denied",
  );

  const p = await open(b, admin, "/commerce/plans");
  const bound = (await call("/commerce/products")).items.find(
    (i) => i.product.routing_id,
  );
  assert(bound);
  // A stale directory response, with real persisted binding and real write service.
  const key = bound.product.routing_id;
  await p.route(hub + "/commerce/products", async (route) => {
    const upstream = await route.fetch();
    const data = await upstream.json();
    data.plans = data.plans.filter((plan) => plan.id !== key);
    await route.fulfill({ response: upstream, json: data });
  });
  let edits = 0;
  p.on("request", (req) => {
    if (req.method() === "PUT") edits++;
  });
  await p.reload();
  await p
    .locator("button.commerce-row")
    .filter({ hasText: bound.product.slug })
    .click();
  const dialog = p.getByRole("dialog");
  await dialog.getByText(new RegExp("已失效或变更.*#" + key)).waitFor();
  await button(dialog, "编辑套餐").click();
  assert.equal(await input(dialog, "plan").inputValue(), "");
  await fill(dialog, "usd1", "9.99");
  await fill(dialog, "reason", "Price only");
  await dialog.locator("[type=submit]").click();
  assert(!(await input(dialog, "plan").evaluate((el) => el.checkValidity())));
  assert.equal(edits, 0);
  assert.equal(
    (await call("/commerce/products")).items.find((i) => i.id === bound.id)
      .product.routing_id,
    key,
  );
  await input(dialog, "plan").selectOption("none");
  assert(await input(dialog, "plan").evaluate((el) => el.checkValidity()));
  await p.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await p.unroute(hub + "/commerce/products");
  console.log(
    "PASS missing routing plan shows original ID, no silent unbind on price edit",
  );
  await button(p, "站点品牌").click();
  await button(p, "编辑品牌").click();
  const name = "Review " + password().slice(0, 7),
    keys = [],
    drafts = [];
  await fill(dialog, "name", name);
  await fill(dialog, "reason", "Testing retry");
  await p.route(hub + "/commerce/brand/versions", async (route) => {
    keys.push(route.request().headers()["idempotency-key"]);
    const res = await route.fetch();
    assert.equal(res.status(), 200);
    drafts.push((await res.json()).id);
    if (keys.length === 1) return route.abort("timedout");
    await route.fulfill({ response: res });
  });
  await button(dialog, "提交复核").click();
  await dialog.getByRole("alert").waitFor();
  await button(dialog, "提交复核").click();
  await dialog.waitFor({ state: "detached" });
  assert(keys[0] && keys[0] === keys[1] && drafts[0] === drafts[1]);
  assert.equal(
    (await call("/commerce/brand")).versions.filter(
      (v) => v.config.name === name,
    ).length,
    1,
  );
  await button(p, "编辑品牌").click();
  await fill(dialog, "name", name + " II");
  await save(dialog, "提交复核");
  assert(keys[2] && keys[2] !== keys[1] && drafts[2] !== drafts[1]);
  console.log(
    "PASS real committed draft survives lost response, single retry key, fresh key on new intent",
  );
} finally {
  await b.close();
}
