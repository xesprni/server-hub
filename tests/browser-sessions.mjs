// Real local sign-in. Intercept only controlled responses in this test context.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  TEST_HUB: hub,
  CONSOLE_ORIGIN: site,
  TEST_VIEWER: key,
  TEST_HOST: id,
} = process.env;
for (const url of [hub, site]) assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(key && id);
const b = await chromium.launch({ channel: "chrome", headless: true });
try {
  const login = async (p, k = key) => {
    await p.locator("input[name=key]").fill(k);
    await p.locator(".gate .btn-primary").click();
  };
  const start = async (path) => {
    const p = await b.newPage({ locale: "zh-CN" });
    p.setDefaultTimeout(5500);
    await p.goto(site + path);
    await login(p);
    return p;
  };
  const deny = (route, status) =>
    route.fulfill({
      status,
      json: {},
      headers: { "access-control-allow-origin": site },
    });
  const cleared = async (p, label) => {
    await p.waitForTimeout(350);
    const clean = await p.evaluate(
      () =>
        !document.querySelector(".workspace,dialog,tr,.host-card") &&
        sessionStorage.length === 0,
    );
    console.log(label, "cleared", clean);
    assert(clean);
    assert.equal(new URL(p.url()).pathname, "/");
  };
  for (const path of [
    "/audit-events",
    "/hosts",
    "/notifications",
    "/traffic",
  ]) {
    const p = await start(path);
    await p.locator(".record-table").waitFor();
    await p.evaluate(() => sessionStorage.setItem("upload:test", "fixture"));
    if (path === "/audit-events") {
      await p.locator(".record-table tbody button").first().click();
      await p.getByRole("dialog").waitFor();
    }
    await p.route(hub + path, (r) => deny(r, 403));
    await p
      .locator(".topbar-right button")
      .last()
      .evaluate((el) => el.click());
    await cleared(p, path);
    await p.close();
  }
  const p = await start("/monitor/" + id);
  await p.locator(".chart-stage").first().waitFor();
  await p.locator('.context-tabs a[href*="tab=alerts"]').click();
  await p.getByRole("button", { name: "告警事件", exact: true }).waitFor();
  await p.route(hub + "/incidents?*", (r) => deny(r, 401));
  await p.getByRole("button", { name: "告警事件", exact: true }).click();
  await cleared(p, "action expired");
  await p.close();
  const a = await start("/hosts/" + id);
  await a.locator(".ops-grid").waitFor();
  await a.route(hub + "/hosts/" + id + "/instances", (r) => deny(r, 403));
  await a.locator(".topbar-right button").last().click();
  await cleared(a, "nested request");
  await a.close();
  // Hold an obsolete /me failure past a real second sign-in. Ignore cancellation
  // in the test transport so the response-generation guard itself is exercised.
  for (const status of [200, 401, 403]) {
    const q = await b.newPage({ locale: "zh-CN" });
    q.setDefaultTimeout(6000);
    await q.addInitScript(() => {
      const actual = window.fetch;
      let calls = 0;
      window.fetch = async (url, opts) => {
        if (String(url).endsWith("/me") && ++calls === 1) {
          return new Promise((resolve) => {
            window.release = (code) =>
              resolve(
                new Response(
                  JSON.stringify({
                    name: "obsolete-user",
                    permissions: ["admin"],
                    menus: [],
                  }),
                  { status: code },
                ),
              );
          });
        }
        return actual(url, opts);
      };
    });
    await q.goto(site + "/hosts");
    await login(q);
    await q.waitForFunction(() => !!window.release);
    await login(q);
    await q.locator(".record-table tbody tr").first().waitFor();
    await q.evaluate((code) => window.release(code), status);
    await q.waitForTimeout(125);
    assert(
      await q.evaluate(
        () =>
          !!sessionStorage.getItem("session") &&
          !document.body.innerText.includes("obsolete-user"),
      ),
    );
    await q.close();
  }
  const q = await start("/monitor");
  await q.locator(".fleet-list tbody tr").first().waitFor();
  await q
    .locator("aside button")
    .filter({ hasText: "退出" })
    .first()
    .evaluate((e) => e.click());
  await q.getByRole("button", { name: "确认执行", exact: true }).click();
  await cleared(q, "logout");
  await login(q);
  await q.locator(".fleet-list tbody tr").first().waitFor();
  await q.close();
  console.log("PASS end-to-end invalidation and out-of-order identity results");
} finally {
  await b.close();
}
