import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  launch,
  watch,
  portal,
  site,
  admin,
  open,
  button,
} from "./portal-browser.mjs";
import { hub } from "./console-browser.mjs";
import { buyer, shot } from "./service-fixture.mjs";
import {
  validSubscription,
  validCustomer,
} from "../console/src/commerce/links.ts";
import { formatBytes } from "../shared/web/bytes.ts";

for (const v of [
  null,
  undefined,
  123,
  {},
  "../a",
  "123%2f456",
  "000",
  "0",
  "-1",
  "9223372036854775808",
]) {
  assert(!validSubscription(v) && !validCustomer(v));
}
assert(
  validSubscription("9223372036854775807") &&
    validCustomer(crypto.randomUUID()),
);
for (const lang of ["zh-CN", "zh-TW", "en", "ja", "ko", "ru"]) {
  assert.equal(formatBytes(600000000000n, lang), "600 GB");
  assert.equal(formatBytes(0n, lang), "0 B");
  assert.equal(
    formatBytes(1600000000000n, lang),
    new Intl.NumberFormat(lang).format(1.6) + " TB",
  );
}
const browser = await launch();
try {
  const {
    p,
    uid,
    ids: [sid],
  } = await buyer(browser);
  const clean = watch(p, [503, 401]);
  const fixture = (op) =>
    execFileSync("python3", ["tests/shop_browser_fixture.py", uid, op], {
      encoding: "utf8",
    }).trim();
  await p.setViewportSize({ width: 1440, height: 900 });
  for (const theme of ["light", "dark"]) {
    await p.evaluate((t) => localStorage.setItem("portal-theme", t), theme);
    await p.goto(portal + "/services");
    await p.locator("[data-renew]").nth(1).waitFor();
    const choices = p.locator(".segmented button");
    assert.equal(await choices.count(), 5);
    let minimum = 100;
    for (const index of [1, 2, 3, 4, 0]) {
      await choices.nth(index).click();
      await p
        .locator(".segmented [aria-pressed=true]")
        .evaluate((el) =>
          Promise.all(
            el.getAnimations({ subtree: true }).map((a) => a.finished),
          ),
        );
      const ratio = await p
        .locator(".segmented [aria-pressed=true] b")
        .evaluate((el) => {
          const style = getComputedStyle(el),
            parent = getComputedStyle(el.parentElement);
          if (parent.color !== style.color) return 0;
          const rgb = (s) =>
            s
              .match(/[\d.]+/g)
              .slice(0, 3)
              .map(Number);
          const bg = rgb(parent.backgroundColor);
          const fg = rgb(style.color).map(
            (v, i) => bg[i] + Number(style.opacity) * (v - bg[i]),
          );
          function l(c) {
            return c.reduce((t, x, i) => {
              const s = x / 255;
              return (
                t +
                [0.2126, 0.7152, 0.0722][i] *
                  (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4)
              );
            }, 0);
          }
          return (
            (Math.max(l(fg), l(bg)) + 0.05) / (Math.min(l(fg), l(bg)) + 0.05)
          );
        });
      minimum = Math.min(minimum, ratio);
      assert(ratio >= 4.5);
    }
    await shot(p, ".segmented", "counts-" + theme);
    console.log(
      "PASS five active counts, minimum contrast",
      theme,
      minimum.toFixed(2),
    );
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(portal + "/services/" + sid);
  for (const kind of ["reset", "rotate"]) {
    const trigger = p.locator("[data-risk=" + kind + "]");
    await trigger.focus();
    await trigger.press("Enter");
    await p.locator("[data-confirm]").waitFor();
    assert(await p.locator("[data-confirm]").isDisabled());
    assert(
      await p
        .locator("dialog")
        .evaluate(
          (el) =>
            getComputedStyle(el).bottom === "0px" &&
            el.contains(document.activeElement),
        ),
    );
    await p.keyboard.press("Escape");
    await p.locator("dialog").waitFor({ state: "detached" });
    assert(await trigger.evaluate((el) => document.activeElement === el));
  }
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.goto(portal + "/account?tab=inbox");
  await p.locator(".mail-row").first().click();
  await p.locator(".mail-row[aria-pressed=true][data-unread=false]").waitFor();
  const calls = [];
  await p.route("**/api/inbox/**", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    calls.push(new URL(route.request().url()).pathname);
    if (calls.length === 1)
      return route.fulfill({ status: 503, json: { code: "UNAVAILABLE" } });
    return route.continue();
  });
  await button(p, "全部已读").click();
  await p.locator(".inbox [role=alert] button").click();
  await p.locator(".bell-count").waitFor({ state: "detached" });
  assert.deepEqual(calls, ["/api/inbox/read-all", "/api/inbox/read-all"]);
  await p.unroute("**/api/inbox/**");
  console.log(
    "PASS mobile risk focus and checkbox, failed mark-all retries original action",
  );
  await p.goto(portal + "/services");
  await p.locator("[data-renew]").nth(1).waitFor();
  const counts = [];
  const histories = [];
  p.on("response", (r) => {
    const u = new URL(r.url());
    if (u.pathname === "/api/inbox/unread") counts.push(r.status());
    if (u.pathname === "/api/inbox") histories.push(r.status());
  });
  const stamp = fixture("idle");
  await p.waitForTimeout(10600);
  assert(counts.filter((s) => s === 200).length >= 2 && histories.length === 0);
  assert.equal(fixture("seen"), stamp);
  const refreshed = Promise.all(
    ["/api/services", "/api/orders", "/api/auth/context"].map((path) =>
      p.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === path &&
          r.status() === 200 &&
          r.request().headers()["x-portal-poll"] === "1",
      ),
    ),
  );
  await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await refreshed;
  assert.equal(fixture("seen"), stamp);
  const expired = fixture("expired");
  await p.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/inbox/unread" && r.status() === 401,
  );
  await p.locator('main .notice a[href="/auth?next=services"]').waitFor();
  assert.equal(await p.locator(".services-grid").count(), 0);
  assert.equal(fixture("seen"), expired);
  clean();
  console.log(
    "PASS two passive badge cycles, no inbox fetch, context and service refresh without heartbeat, idle timeout",
  );

  const a = await open(browser, admin, "/commerce/plans?tab=notices", 1440);
  const verify = watch(a);
  const tabs = a.locator(".context-tabs button");
  async function selected(index) {
    await tabs
      .nth(index)
      .and(a.locator(".btn-secondary[aria-pressed=true]"))
      .waitFor();
    assert.equal(
      await a.locator(".context-tabs button.btn-secondary").count(),
      1,
    );
    assert.equal(
      await a.locator(".context-tabs [aria-pressed=true]").count(),
      1,
    );
  }
  await selected(2);
  for (const idx of [0, 1, 2]) {
    await tabs.nth(idx).click();
    await selected(idx);
  }
  await a.goBack();
  await selected(1);
  await a.goForward();
  await selected(2);
  await shot(a, ".context-tabs", "tabs");
  await button(a, "新建公告").click();
  const legends = a.locator(".commerce-body legend");
  await legends.nth(5).waitFor();
  assert.deepEqual(await legends.allTextContents(), [
    "简体中文 (zh-CN)",
    "繁體中文 (zh-TW)",
    "English (en)",
    "日本語 (ja)",
    "한국어 (ko)",
    "Русский (ru)",
  ]);
  await shot(a, ".commerce-body form", "notice-languages");
  await a.keyboard.press("Escape");
  const content = Object.fromEntries(
    ["zh-CN", "zh-TW", "en", "ja", "ko", "ru"].map((l) => [
      l,
      { title: l, body: "line one\nline two" },
    ]),
  );
  for (let i = 0; i < 21; i++) {
    const response = await fetch(hub + "/commerce/announcements", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
        Authorization: "Bearer " + admin,
      },
      body: JSON.stringify({
        expected: 0,
        translations: content,
        reason: "test",
      }),
    });
    assert.equal(response.status, 200);
  }
  await a.reload();
  await a.locator("[data-notice]").nth(19).waitFor();
  assert.equal(await a.locator("[data-notice]").count(), 20);
  await a.locator("[data-notices-older]").click();
  await a.locator("[data-notices-newer]:enabled").waitFor();
  const last = await a.locator("[data-notice]").count();
  assert(last >= 1 && last <= 20);
  await a.locator("[data-notices-newer]").click();
  await a.locator("[data-notices-newer]:disabled").waitFor();
  await a.route("**/commerce/announcements?*", (r) =>
    r.fulfill({
      json: [
        {
          id: crypto.randomUUID(),
          revision: 1,
          translations: { ja: { title: "test", body: "sample" } },
          published: false,
        },
      ],
    }),
  );
  await a.reload();
  await a.locator("[data-notice]").first().click();
  await a.locator("[data-notice-action=edit]").click();
  assert.equal(await a.locator('[name="zh-TW-body"]').inputValue(), "");
  await a.keyboard.press("Escape");
  await a.goto(site + "/commerce/customers?customer=" + uid);
  const service = a.locator('[data-service="' + sid + '"]');
  await service.locator("a").waitFor();
  assert.match(await service.innerText(), /0 B \/ 600 GB/);
  await shot(a, '[data-service="' + sid + '"] span[title]', "customer-usage");
  await a.route("**/commerce/customers/*/services", async (r) => {
    const source = await r.fetch(),
      rows = await source.json();
    await r.fulfill({
      response: source,
      json: rows.map((v, i) => ({
        ...v,
        subscription_id: i ? "../billing" : undefined,
        quota: "1600000000000",
      })),
    });
  });
  await a.reload();
  await service.waitFor();
  assert.match(await service.innerText(), /0 B \/ 1\.6 TB/);
  assert.equal(await a.locator("[data-service] a").count(), 0);
  verify();
  console.log(
    "PASS deep-link tabs, back and forward, six language labels, notice pages and missing translations, GB and TB, malformed links suppressed",
  );
} finally {
  await browser.close();
}
