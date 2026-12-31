// A restricted monitor/hosts/rules/audit viewer and a populated loopback preview.
// The second half adds edge cases in one browser page only. No server writes.
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  CONSOLE_ORIGIN: site,
  TEST_HUB: hub,
  TEST_VIEWER: reader,
  TEST_HOST: host,
} = process.env;
for (const url of [site, hub]) assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(reader && reader.length >= 32 && host && /^[\w.-]+$/.test(host));
const events = [
  ["expired", "已到期", "Expired", "crit"],
  ["expiring", "即将到期", "Expiring soon", "warn"],
  ["resource", "资源告警", "Resource alert", "crit"],
  ["regional", "区域探测异常", "Regional probe failure", "warn"],
  ["offline", "主机离线", "Host offline", "crit"],
  ["recovered", "已恢复", "Recovered", "ok"],
  ["service", "服务异常", "Service failure", "crit"],
  ["multi", "多地区探测异常", "Multi-region failure", "crit"],
  ["single", "单点探测异常", "Single-probe failure", "warn"],
  ["interrupted", "监测中断", "Monitoring interrupted", "crit"],
  [
    "future-status",
    "未识别 · future-status",
    "Unrecognized · future-status",
    "missing",
  ],
];
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const lang of ["zh", "en"])
    for (const theme of ["light", "dark"]) {
      const en = lang === "en";
      const p = await browser.newPage({
        viewport: { width: 984, height: 1027 },
        locale: en ? "zh-CN" : "en-US",
        timezoneId: "Asia/Hong_Kong",
      });
      p.setDefaultTimeout(7000);
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.name));
      await p.addInitScript(
        ([l, t]) => {
          localStorage.setItem("hub.language", l);
          localStorage.setItem("hub.mode", t);
          window.violations = [];
          document.addEventListener("securitypolicyviolation", (e) =>
            window.violations.push(e.violatedDirective),
          );
        },
        [lang, theme],
      );
      const open = (path) => p.goto(site + path);
      const rows = p.locator(".record-table tbody tr");
      const search = p.locator(".toolbar input");
      const dialog = p.getByRole("dialog");
      const close = async () => {
        await p.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
      };
      const response = await open("/notifications");
      assert.match(
        response.headers()["content-security-policy"],
        /default-src 'self'/,
      );
      await p.locator("input[name=key]").fill(reader);
      await p.locator(".gate .btn-primary").click();
      await rows.first().waitFor();
      const download = en ? "Download rate" : "网络下载速率";
      await search.fill(download);
      await rows.first().waitFor();
      assert(
        (await rows.allInnerTexts()).every(
          (t) => t.includes(download) && !t.includes("resource-rx"),
        ),
      );
      await search.fill(en ? "Recovered" : "已恢复");
      await rows.first().waitFor();
      assert(
        (await rows.first().locator(".status-pill").getAttribute("class"))
          .split(" ")
          .includes("ok"),
      );
      await search.fill(download);
      const original = await rows
        .first()
        .locator(".status-pill")
        .first()
        .innerText();
      await rows.first().getByRole("button").click();
      await dialog.waitFor();
      const event = await dialog.innerText();
      for (const term of [download, original, en ? "Inbox" : "站内通知"])
        assert(event.includes(term), term);
      assert(!/resource-rx|\binbox\b/.test(event));
      await close();
      await open("/audit-events");
      await search.fill(en ? "View current account" : "查看当前账号");
      await rows.first().getByRole("button").click();
      const audit = await dialog.innerText();
      assert(
        audit.includes(en ? "Request ID" : "请求编号") && audit.includes("200"),
      );
      assert(!/request_id|\bme\b|T\d\d:\d\d/.test(audit));
      await dialog.locator(".audit-original summary").click();
      assert.match(await dialog.innerText(), /\bme\b/);
      await close();
      await open("/hosts/" + host);
      const ops = p.locator(".ops-grid");
      await ops.waitFor();
      assert.match(await ops.innerText(), en ? /Host monitoring/ : /主机监控/);
      const services = p.locator(".table-card tbody");
      await services.locator("tr").first().waitFor();
      const inventory = await services.innerText();
      assert(inventory.includes(en ? "View only" : "仅查看"));
      assert(
        inventory.includes(en ? "Running" : "运行中") &&
          inventory.includes(en ? "Stopped" : "已停止"),
      );
      await open("/alerts");
      await p.locator(".interactive").filter({ hasText: host }).first().click();
      await p.locator(".rule-builder").waitFor();
      assert.match(
        await p
          .locator(".rule-builder .checks")
          .filter({
            has: p.locator('[name="channels"][value="inbox"]:checked'),
          })
          .innerText(),
        en ? /Inbox/ : /站内通知/,
      );
      await close();
      await open("/monitor/" + host);
      const bgp = p
        .locator(".carrier-card-head")
        .filter({ hasText: "BGP" })
        .first();
      await bgp.waitFor();
      assert.equal((await bgp.innerText()).match(/BGP/gi)?.length, 1);
      // Exercise codes absent from the current fleet, including arbitrary names.
      const extra = events.map(([status], i) => ({
        id: i,
        host: "monitor",
        source: [
          "cm",
          "cu",
          "resource-rx",
          "resource-tx",
          "offline",
          "ct",
          "svc-ready",
          "bgp",
          "memory",
          "monitor-transport",
          "Custom.CU-1",
        ][i],
        status,
        priority: "warning",
        recipient: "running",
        at: 1735689600,
        channels: ["inbox", "smtp"],
      }));
      await p.route(hub + "/notifications", (route) =>
        route.fulfill({
          json: extra,
          headers: { "access-control-allow-origin": site },
        }),
      );
      await open("/notifications");
      await rows.first().waitFor();
      assert.equal(await rows.count(), events.length);
      for (const [i, [status, zh, us, tone]] of events.entries()) {
        const row = rows.nth(i),
          pill = row.locator(".status-pill").first();
        assert.equal(await pill.innerText(), en ? us : zh);
        assert((await pill.getAttribute("class")).split(" ").includes(tone));
        const colors = await pill.evaluate((el, tone) => {
          const sample = document.createElement("span");
          sample.style.color = "var(--status-" + tone + ")";
          el.append(sample);
          const pair = [
            getComputedStyle(el).color,
            getComputedStyle(sample).color,
          ];
          sample.remove();
          return pair;
        }, tone);
        assert.equal(colors[0], colors[1], status);
        assert.equal(await row.locator("td").first().innerText(), "monitor");
        assert.match(await row.innerText(), en ? /Warning/ : /警告/);
      }
      for (const [i, target] of [
        [0, en ? "Mobile" : "移动"],
        [1, en ? "Unicom" : "联通"],
        [6, en ? "Service ready" : "服务 ready"],
        [8, "memory"],
        [10, "Custom.CU-1"],
      ])
        assert.equal(
          await rows.nth(i).locator("td").nth(1).innerText(),
          target,
        );
      await search.fill("Custom.CU-1");
      assert.equal(await rows.count(), 1);
      await rows.first().getByRole("button").click();
      assert.match(await dialog.innerText(), /running/);
      assert.equal(await dialog.locator(".status-pill.ok").count(), 0);
      assert.deepEqual(await p.evaluate(() => window.violations), []);
      assert.deepEqual(errors, []);
      console.log(
        "PASS",
        lang,
        theme,
        "localized search, details, audit, capabilities, BGP, 11 event tones, custom IDs, CSP",
      );
      await p.close();
    }
} finally {
  await browser.close();
}
