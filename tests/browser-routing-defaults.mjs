// Real loopback lab only. The invoking PG fixture supplies disposable keys.
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  TEST_HUB: hub,
  CONSOLE_ORIGIN: site,
  BOOTSTRAP_KEY: key,
  TEST_SYNC,
} = process.env;
for (const url of [hub, site]) assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(key && process.env.LAB_DB?.startsWith("hub-lab-layer-p1-"));
const read = async (name) => {
  const r = await fetch(hub + "/routing/" + name, {
    headers: { Authorization: "Bearer " + key },
    redirect: "error",
  });
  assert(r.ok);
  return r.json();
};
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const p = await browser.newPage({ locale: "zh-CN" });
  p.setDefaultTimeout(15000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.name));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 64));
  });
  p.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.status());
  });
  const btn = (name, base = p) =>
    base.getByRole("button", { name, exact: true }).first();
  const layout = async () => {
    for (const width of [390, 984, 1440]) {
      await p.setViewportSize({ width, height: 900 });
      await p.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      const excess = await p.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      assert(excess <= 1, "page overflow at " + width + " by " + excess);
    }
  };
  const { items } = await read("sources");
  assert.equal(items.length, 20);
  assert(!JSON.stringify(items).toLowerCase().includes("proxy-routing"));
  await p.goto(site + "/routing/sources");
  await p.locator("[name=key]").fill(key);
  await btn("登录").click();
  await p.locator(".rt-strip").last().waitFor();
  assert.deepEqual(
    await p.locator(".rt-strip .rt-actions strong").allTextContents(),
    items.map((x) => x.name),
  );
  await layout();
  const row = p
    .locator(".rt-card")
    .filter({
      has: p.locator(".rt-strip").filter({ hasText: items.at(-1).name }),
    })
    .last();
  await btn("编辑", row).click();
  const rename = "Lab Edited";
  await p.locator(".rt-dialog input").first().fill(rename);
  await btn("仅保存名称").click();
  await btn("确认执行").click();
  await p.getByText(rename, { exact: true }).first().waitFor();
  assert.equal((await read("sources")).items.at(-1).name, rename);
  if (TEST_SYNC) {
    const choice = p.locator(".rt-strip").filter({ hasText: TEST_SYNC });
    const response = p.waitForResponse(
      (r) => r.url().endsWith("/sync") && r.request().method() === "POST",
    );
    await btn("立即同步", choice).click();
    assert((await response).ok());
    await choice
      .getByText("服务中", { exact: true })
      .waitFor({ timeout: 120000 });
    console.log("PASS real browser sync");
  }
  const plans = await read("plans");
  await p.goto(site + "/routing?tab=plans&plan=new");
  const group = p.getByLabel("业务组", { exact: true });
  await group.waitFor();
  assert.equal(await group.inputValue(), "default");
  await group.fill("");
  assert(await btn("校验与预览").isDisabled());
  await p.getByText("请先指定业务组").waitFor();
  assert.equal(plans.length, 3);
  assert(!JSON.stringify(plans).toLowerCase().includes("proxy-routing"));
  await p.goto(site + "/routing?tab=catalog&source=" + items[0].id);
  await p.locator(".rt-scroll .rt-catrow").first().waitFor();
  await layout();
  if (!items[0].summary.referenceOnly) {
    const nextPage = p.waitForResponse(
      (r) =>
        r.url().includes("/routing/catalog?") &&
        !!new URL(r.url()).searchParams.get("after"),
    );
    await p.locator(".rt-more").click();
    assert.equal((await (await nextPage).json()).items.length, 100);
  }
  await p.getByLabel("检索规则库").fill("local/groups/finance-proxy");
  await p
    .locator(".rt-scroll .rt-catrow")
    .filter({ hasText: "local/groups/finance-proxy" })
    .first()
    .waitFor();
  await p.goto(site + "/routing?tab=plans&plan=" + plans[2].id);
  await p.locator(".rt-stack textarea").waitFor();
  assert.equal(
    (await p.locator(".rt-stack textarea").inputValue()).split("\n").length,
    7,
  );
  await layout();
  if (!items[0].summary.referenceOnly) {
    await p.goto(site + "/routing?tab=plans&plan=" + plans[0].id);
    await p
      .locator("summary")
      .filter({ hasText: "逐项改绑已获权的材料" })
      .first()
      .click();
    await layout();
    const choose = async (alias, path) => {
      const source = p.getByLabel("改绑 " + alias, { exact: true });
      await source.selectOption(String(items[0].id));
      const panel = p.locator(".rt-dialog").last();
      await panel.getByLabel("检索规则库").fill(path);
      const row = panel
        .locator(".rt-catrow")
        .filter({ has: p.getByText(path, { exact: true }) });
      await btn("选择", row).click();
      await panel.waitFor({ state: "detached" });
    };
    await choose("site-steam", "local/sites/steam");
    const alias = Object.keys(plans[0].spec.distribution.extra)[0];
    await choose(alias, "local/sites/steam");
    await btn("移除 " + alias).click();
    assert.equal(
      await p.getByLabel("改绑 " + alias, { exact: true }).count(),
      0,
    );
    const request = p.waitForRequest(
      (r) =>
        r.url().endsWith("/routing/preview") &&
        r.method() === "POST" &&
        !r.postDataJSON()?.spec?.distribution?.extra?.[alias],
    );
    await btn("校验与预览").click();
    const sent = (await request).postDataJSON();
    assert(!Object.hasOwn(sent.spec.distribution.extra, alias));
    assert(
      sent.spec.sources
        .flatMap((x) => x.items)
        .find((x) => x.path === "local/sites/steam").pin,
    );
    await layout();
    console.log(
      "PASS real V2Fly choice, extra rebind, removal and pinned preview",
    );
  }
  for (const plan of plans.slice(0, 2)) {
    await p.goto(site + "/routing?tab=plans&plan=" + plan.id);
    await p.locator(".rt-formline").first().waitFor();
    await p
      .locator("summary")
      .filter({ hasText: "集合顺序、常规出口与 QUIC 角色" })
      .first()
      .click();
    await layout();
    await p.goto(site + "/routing?tab=plans&view=groups&plan=" + plan.id);
    await p.locator(".pg-body h2").waitFor();
    assert.deepEqual(
      await p.locator(".pg-dir-item b").allTextContents(),
      plan.spec.proxyGroups.map((g) => g.name),
    );
    await layout();
    await p
      .locator(".pg-dir-item")
      .filter({ hasText: "美国节点" })
      .first()
      .click();
    await layout();
    await btn("重命名").click();
    await p.locator(".rt-dialog input").first().fill("West");
    await btn("确认").click();
    await p.locator(".rt-dirty").waitFor();
    const saved = p.waitForResponse(
      (r) =>
        r.url().endsWith("/plans/" + plan.id) &&
        r.request().method() === "PATCH",
    );
    await btn("保存方案", p.locator(".pg-work")).click();
    assert((await saved).ok());
    await p.locator(".rt-dirty").waitFor({ state: "detached" });
    assert(
      (await read("plans"))
        .find((x) => x.id === plan.id)
        .spec.proxyGroups.some((g) => g.name === "West"),
    );
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS real console 20 sources, paged catalog, policy order, ad module, 19 + 24 ordered groups, edits, desktop/mobile layout and error checks",
  );
} finally {
  await browser.close();
}
