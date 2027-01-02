// Use the synthetic data and private loopback endpoints from routing_revision.py.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  TEST_HUB: hub,
  CONSOLE_ORIGIN: site,
  BOOTSTRAP_KEY: key,
  FAST_SOURCE: fast,
  RATE_SOURCE: rate,
} = process.env;
for (const origin of [hub, site])
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(key && process.env.LAB_DB?.startsWith("hub-lab-layer-p1-"));
async function api(path, body, method = body ? "POST" : "GET") {
  const r = await fetch(hub + "/routing/" + path, {
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    method,
    body: JSON.stringify(body),
    redirect: "error",
  });
  assert.equal(r.status, 200);
  return r.json();
}
const get = async (id) =>
  (await api("sources")).items.find((s) => s.id === Number(id));
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const p = await browser.newPage({ locale: "zh-CN" });
  p.setDefaultTimeout(15000);
  const errors = [];
  let expectedConflict = false,
    conflicts = 0;
  p.on("pageerror", (e) => errors.push(e.name));
  p.on("console", (m) => {
    if (m.type() === "error" && !(expectedConflict && m.text().includes("409")))
      errors.push("console error");
  });
  p.on("response", (r) => {
    if (r.status() === 409 && expectedConflict && r.url().endsWith("/impact"))
      conflicts++;
    else if (r.status() >= 400) errors.push(r.status());
  });
  const btn = (name, base = p) =>
    base.getByRole("button", { name, exact: true }).first();
  const card = (name) =>
    p
      .locator(".rt-card")
      .filter({ has: p.locator(".rt-strip").filter({ hasText: name }) })
      .last();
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
  const waitForPatch = (id) =>
    p.waitForResponse(
      (r) =>
        r.url().endsWith("/sources/" + id) && r.request().method() === "PATCH",
    );
  await p.goto(site + "/routing/sources");
  await p.locator("[name=key]").fill(key);
  await btn("登录").click();
  await p.locator(".rt-strip").last().waitFor();
  await layout();
  const old = await get(fast);
  // Open the editor first, complete the actual fixture sync from a second
  // session and save before the page reloads. The editor still holds old.
  await btn("编辑", card(old.name)).click();
  const name = p.locator(".rt-dialog input").first();
  await name.fill("quick-edit");
  await api("sources/" + fast + "/sync", {});
  await p.waitForFunction(
    async ({ hub, key, id }) => {
      const r = await fetch(hub + "/routing/sources", {
        headers: { Authorization: "Bearer " + key },
      });
      return (
        (await r.json()).items.find((x) => x.id === Number(id)).state !==
        "syncing"
      );
    },
    { hub, key, id: fast },
    { polling: 80 },
  );
  await btn("仅保存名称").click();
  const saved = waitForPatch(fast);
  await btn("确认执行").click();
  const response = await saved;
  assert.equal(response.status(), 200);
  assert.equal(response.request().postDataJSON().revision, old.revision + 1);
  await card("quick-edit").waitFor();
  assert.equal((await get(fast)).name, "quick-edit");
  // A second operator must win if they saved while the dialog was open.
  await btn("编辑", card("quick-edit")).click();
  await name.fill("must-not-win");
  const before = await get(fast);
  const url = "sources/" + fast;
  const impact = await api(url + "/impact", {});
  await api(
    url,
    {
      revision: before.revision,
      confirmed: true,
      proof: impact.proof,
      name: "concurrent-edit",
    },
    "PATCH",
  );
  expectedConflict = true;
  await btn("仅保存名称").click();
  await p
    .getByText("版本或引用已变化，请刷新数据并重新确认。")
    .first()
    .waitFor();
  assert.equal((await get(fast)).name, "concurrent-edit");
  assert.equal(conflicts, 1);
  await p.keyboard.press("Escape");
  expectedConflict = false;
  console.log("PASS Playwright sync-only rename and competing edit rejected");
  await p.reload();
  const inactive = card("private-operator-2");
  await btn("停用", inactive).click();
  await btn("确认执行").click();
  await btn("启用", inactive).waitFor();
  const limiter = await get(rate);
  await btn("立即同步", card(limiter.name)).click();
  const good = card("private-operator-0");
  await good.getByText(/上游限流，暂停同步至/).waitFor();
  assert(await btn("立即同步", good).isDisabled());
  assert(await btn("启用", inactive).isEnabled());
  await btn("启用", inactive).click();
  await btn("确认执行").click();
  await btn("停用", inactive).waitFor();
  assert((await get(3)).enabled);
  await layout();
  await good.getByText(/上游限流，暂停同步至/).waitFor({ state: "detached" });
  assert(await btn("立即同步", good).isEnabled());
  assert.equal((await get(rate)).retryAt, 0);
  assert.equal(await inactive.getByText(/上游限流/).count(), 0);
  console.log(
    "PASS Playwright healthy source limit, activation during cooldown, expiry without reload",
  );
  await p.goto(site + "/routing?tab=plans&plan=1");
  await p
    .locator("summary")
    .filter({ hasText: "逐项改绑已获权的材料" })
    .first()
    .click();
  const choose = async (alias, expected) => {
    const selector = p.getByLabel("改绑 " + alias, { exact: true });
    const options = await selector
      .locator("option")
      .evaluateAll((xs) => xs.map((x) => x.value));
    assert(options.includes("21") && !options.includes("22"));
    assert.equal(options.includes("3"), !alias.startsWith("dns-"));
    const request = p.waitForResponse((r) =>
      r.url().includes("/routing/catalog?"),
    );
    await selector.selectOption("21");
    const response = await request;
    assert.equal(response.status(), 200);
    assert.equal((await response.json()).total, 1);
    const panel = p.locator(".rt-dialog").last();
    const codes = panel.locator(".rt-catrow code");
    await codes.first().waitFor();
    assert.deepEqual(await codes.allTextContents(), [expected]);
    await layout();
    return panel;
  };
  const dismiss = async () => {
    const dialog = p.locator(".rt-dialog").last();
    await btn("关闭", dialog).click();
    await dialog.waitFor({ state: "detached" });
  };
  const ms = "geosite/classical/microsoft.list";
  let panel = await choose("site-cn", ms);
  await btn("选择", panel).click();
  await panel.waitFor({ state: "detached" });
  panel = await choose("site-microsoft", ms);
  await btn("选择", panel).click();
  await panel.getByRole("alert").filter({ hasText: "该路径已使用" }).waitFor();
  await dismiss();
  await choose("dns-site-private", "geosite/classical/cn.list");
  await dismiss();
  await p.getByLabel("添加规则集合", { exact: true }).selectOption("21");
  panel = p.locator(".rt-dialog").last();
  await btn("选择", panel).click();
  await panel.getByRole("alert").filter({ hasText: "该路径已使用" }).waitFor();
  await dismiss();
  const alias = Object.keys((await api("plans"))[0].spec.distribution.extra)[0];
  panel = await choose(alias, ms);
  await btn("选择", panel).click();
  await p.locator(".rt-dirty").waitFor();
  const sent = p.waitForRequest(
    (r) =>
      r.url().endsWith("/routing/preview") &&
      r.method() === "POST" &&
      r.postDataJSON().spec?.distribution?.extra?.[alias]?.sourceId === 21,
  );
  await btn("校验与预览").click();
  const extra = (await sent).postDataJSON().spec.distribution.extra[alias];
  assert.equal(extra.path, ms);
  assert.equal(extra.pin.length, 64);
  const src = await get(2);
  const { proof } = await api("sources/2/impact", {});
  await api(
    "sources/2",
    { enabled: false, revision: src.revision, confirmed: true, proof },
    "PATCH",
  );
  p.once("dialog", (dialog) => dialog.accept());
  await p.reload();
  await btn("仅停用方案").click();
  const request = p.waitForResponse(
    (r) =>
      r.request().method() === "PATCH" && r.url() === hub + "/routing/plans/1",
  );
  await btn("确认执行").click();
  const paused = await request;
  assert.equal(paused.status(), 200);
  assert.deepEqual(Object.keys(paused.request().postDataJSON()).sort(), [
    "enabled",
    "revision",
  ]);
  assert.equal((await api("plans"))[0].enabled, false);
  console.log("PASS disable-only PATCH on a blocked plan");
  await layout();
  assert.deepEqual(errors, []);
  console.log(
    "PASS Playwright mixed subset route and DNS, append/replace collisions, explicit extra, 390/984/1440 layout, one expected conflict",
  );
} finally {
  await browser.close();
}
