// Exercise ordinary source synchronization and issuance without editing a plan.
import assert from "node:assert/strict";
import { checkCredits } from "./browser-routing-credits.mjs";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  TEST_HUB: hub,
  CONSOLE_ORIGIN: site,
  BOOTSTRAP_KEY: key,
  TEST_NATIVE_SUB: sub,
} = process.env;
assert(sub && key && process.env.LAB_DB?.startsWith("hub-lab-layer-p1-"));
for (const host of [hub, site])
  assert.match(host, /^http:\/\/127\.0\.0\.1:\d+$/);
const read = async (path) => {
  const r = await fetch(hub + "/routing/" + path, {
    headers: { Authorization: "Bearer " + key },
    redirect: "error",
  });
  assert(r.ok);
  return r.json();
};
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const p = await browser.newPage({ locale: "zh-CN" });
  p.setDefaultTimeout(18000);
  const errors = [],
    synced = new Set();
  p.on("pageerror", (e) => errors.push(e.name));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push("console");
  });
  p.on("response", (r) => {
    if (r.status() >= 400)
      errors.push([
        r.status(),
        r.request().method(),
        new URL(r.url()).pathname.replace(/\/\d+\/.+$/, "/…"),
      ]);
    if (r.url().endsWith("/sync") && r.request().method() === "POST" && r.ok())
      synced.add(r.url());
  });
  p.on("request", (r) => {
    if (
      /^https?:/.test(r.url()) &&
      ![hub, site].includes(new URL(r.url()).origin)
    )
      errors.push("unexpected origin");
  });
  const button = (text, base = p) =>
    base.getByRole("button", { name: text, exact: true }).first();
  const layout = async () => {
    for (const width of [390, 984, 1440]) {
      await p.setViewportSize({ width, height: 900 });
      await p.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        "overflow " + width,
      );
    }
  };
  const initial = (await read("sources")).items;
  assert.equal(initial.length, 20);
  assert(
    initial.every((s) => s.state === "registered" && s.enabled && s.canSync),
  );
  await p.goto(site + "/routing/sources");
  await p.locator("[name=key]").fill(key);
  await button("登录").click();
  await p.locator(".rt-strip").last().waitFor();
  assert.deepEqual(
    await p.locator(".rt-strip .rt-actions strong").allTextContents(),
    initial.map((s) => s.name),
  );
  assert(
    await p
      .locator('img[alt="RouteViews"]')
      .evaluate((img) => img.complete && img.naturalWidth > 0),
  );
  await layout();
  await checkCredits(p);
  await p.goto(site + "/routing?tab=plans&plan=1");
  await button("同步所需来源").click();
  const start = Date.now();
  while (true) {
    const rows = (await read("sources")).items;
    assert.equal(rows.length, 20);
    assert(!rows.some((x) => x.state === "failed"), "upstream sync failed");
    if (rows.every((s) => s.state === "ready")) break;
    assert(Date.now() - start < 180000, "upstream sync deadline");
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  assert.equal(synced.size, 20);
  const plans = await read("plans");
  assert(
    plans.every(
      (p) =>
        p.revision === 1 &&
        p.enabled &&
        p.health.state === "ready" &&
        p.health.formats.length === 1 &&
        !p.health.restrictedInputs?.length,
    ),
  );
  console.log("PASS Chrome 20 sync, three enabled ready, no plan edits");
  for (const [i, plan] of plans.entries()) {
    await p.goto(site + "/routing?tab=links");
    await button("生成下发链接").click();
    const modal = p.locator(".rt-dialog").last();
    await modal
      .getByRole("combobox", { name: "规则方案" })
      .selectOption(String(plan.id));
    await modal.getByLabel("链接名称", { exact: true }).fill("Browser-" + i);
    if (i < 2)
      await modal.getByRole("combobox", { name: "授权订阅" }).selectOption(sub);
    await layout();
    await button("校验并脱敏预览", modal).click();
    await button("确认签发", modal).click();
    const resp = p.waitForResponse(
      (r) =>
        r.request().method() === "POST" && r.url() === hub + "/routing/links",
    );
    await button("确认执行").click();
    const issued = await resp;
    assert(issued.ok());
    const path = (await issued.json()).link;
    assert(path.startsWith("/routing/download/"));
    const rendered = await fetch(hub + path, { redirect: "error" });
    assert.equal(rendered.status, 200);
    const data = await rendered.text();
    assert(!/proxy-routing|geolite|IP-ASN,|meta-rules-dat/i.test(data));
    assert(data.includes(["rule-providers:", "[Rule]", "#!name="][i]));
    await button("已妥善保存").click();
    await p.locator(".rt-dialog").last().waitFor({ state: "detached" });
  }
  assert.equal(
    (await read("links")).filter((l) => l.state === "active").length,
    3,
  );
  await p.goto(site + "/routing/sources");
  await p.locator(".rt-strip").last().waitFor();
  const row = p
    .locator(".rt-card")
    .filter({
      has: p.locator(".rt-strip").filter({ hasText: initial.at(-1).name }),
    })
    .last();
  await button("编辑", row).click();
  await p.locator(".rt-dialog input").first().fill("Observed networks");
  await button("仅保存名称").click();
  await button("确认执行").click();
  await p.getByText("Observed networks", { exact: true }).first().waitFor();
  assert.equal((await read("sources")).items.at(-1).name, "Observed networks");
  await layout();
  assert.deepEqual(errors, []);
  console.log(
    "PASS Chrome three issued links, rename, 390/984/1440, no unexpected requests/errors",
  );
} finally {
  await browser.close();
}
