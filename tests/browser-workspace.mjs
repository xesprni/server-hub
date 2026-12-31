// Exercise the built Assets binding with real sign-in and server-side RBAC.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  launch,
  open,
  site,
  call,
  admin,
  host,
  hub,
  clean,
} from "./console-browser.mjs";
const { TEST_RELEASE: release, TEST_SUB: sub, TEST_GROUP: group } = process.env;
assert(/^[\w.-]+$/.test(host) && group && release && sub);
const browser = await launch();
const routes = [
  "",
  "monitor",
  "hosts",
  "upgrades",
  "alerts",
  "billing",
  "notifications",
  "quota-events",
  "traffic",
  "releases",
  "artifacts",
  "release-policies",
  "machines",
  "nodes",
  "subscriptions",
  "routing",
  "routing/sources",
  "display-grants",
  "roles",
  "grants",
  "audit-events",
  "monitor/" + host,
  "hosts/" + host,
  "releases/" + release,
  "subscriptions/" + sub,
];
assert.equal(new Set(routes).size, 25);
function expectContent(key) {
  if (!key || key === "monitor") return ".fleet-list";
  if (key === "alerts") return ".interactive";
  if (key === "billing") return ".billing-table";
  if (key.startsWith("routing")) return ".rt h1";
  if (key.includes("/")) return "article";
  return ".record-table";
}
const rail = ".nav-rail nav a";
async function links(page, selector) {
  return page
    .locator(selector)
    .evaluateAll((items) => items.map((i) => i.getAttribute("href")));
}
try {
  const p = await open(browser, admin, "/");
  const failures = [];
  p.on("pageerror", (err) => failures.push(err.name));
  p.on("response", (r) => {
    if (r.url().startsWith(hub) && r.status() >= 400)
      failures.push([new URL(r.url()).pathname, r.status()]);
  });
  for (const key of routes) {
    const url = site + "/" + key;
    for (const action of ["direct", "refresh"]) {
      const r = action === "direct" ? await p.goto(url) : await p.reload();
      assert.equal(r.status(), 200);
      await p.locator(expectContent(key)).first().waitFor();
      assert.equal(p.url(), url);
      assert.equal(await p.locator(rail).count(), 11, key);
      assert.equal(await p.locator(".nav-section").count(), 4, key);
      assert.equal(await p.locator(rail + '[aria-current="page"]').count(), 1);
      assert(await clean(p), key);
    }
  }
  assert.deepEqual(failures, []);
  console.log(
    "PASS 25 direct URLs and 25 reloads with authorized data, 4 domains and 11 entries",
  );
  await p.goto(site + "/monitor?mode=map&keep=yes#map");
  await p.locator(".map-svg").waitFor();
  await p.locator(".filter-bar .segmented-btn").first().click();
  assert.equal(p.url(), site + "/monitor?keep=yes");
  for (const [width, language, mode] of [
    [390, "zh", "light"],
    [984, "en", "dark"],
    [1366, "en", "light"],
    [1440, "zh", "dark"],
  ]) {
    await p.setViewportSize({ width, height: 900 });
    await p.addInitScript(
      ([language, mode]) => {
        localStorage.setItem("hub.mode", mode);
        localStorage.setItem("hub.language", language);
      },
      [language, mode],
    );
    await p.goto(site + "/monitor");
    await p.locator(".fleet-list").waitFor();
    assert(await clean(p));
    if (width >= 1366) {
      assert(
        await p
          .locator(".fleet-list")
          .evaluate((n) => n.clientWidth === n.scrollWidth),
      );
      assert(
        await p
          .locator(".rail-scroll")
          .evaluate((n) => n.clientHeight === n.scrollHeight),
      );
    }
    for (const [i, sel] of [
      ".fleet-list",
      ".res-bars",
      ".res-rings",
      ".map-svg",
    ].entries()) {
      await p.locator(".filter-bar .segmented-btn").nth(i).click();
      await p.locator(sel).first().waitFor();
      assert(await clean(p));
    }
    await p.goto(site + "/hosts");
    await p.locator(".record-table tbody td:last-child > a").first().waitFor();
    assert(await clean(p));
    assert(
      await p
        .locator(".record-table tbody td:last-child > a")
        .evaluateAll((nodes) =>
          nodes.every((n) => {
            const range = document.createRange();
            range.selectNodeContents(n);
            return range.getClientRects().length === 1;
          }),
        ),
    );
    await p.goto(site + "/monitor/regional-gateway-with-an-extended-host-id");
    await p.locator(".chart-stage").first().waitFor();
    assert(await clean(p));
    assert.equal(await p.locator(".host-workbench .context-tabs a").count(), 5);
    await p.locator(".quick-switch summary").click();
    await p.locator(".host-switch input").fill(host);
    const choice = p
      .locator(".host-switch a")
      .filter({ hasText: host })
      .first();
    await choice.click();
    await p.locator(".workbench-head").waitFor();
    assert.equal(p.url(), site + "/monitor/" + host);
    await p.locator('.host-workbench nav a[href^="/hosts/"]').click();
    await p.locator(".ops-grid").waitFor();
    assert.equal(p.url(), site + "/hosts/" + host);
    await p.reload();
    await p.locator(".ops-grid").waitFor();
    assert(await clean(p));
    console.log(
      "PASS",
      width,
      language,
      mode,
      "all four modes, long host, quick switch and tab reload",
    );
  }
  await p.close();
  const cases = [
    [
      "monitor",
      [],
      ["monitor", "notifications", "billing"],
      "monitor",
      "hosts",
    ],
    ["rules monitor", [], ["monitor", "alerts", "billing"], "monitor", "hosts"],
    ["hosts", [], ["hosts"], "hosts", "monitor"],
    ["monitor hosts", ["monitor"], ["monitor"], "monitor", "hosts"],
    ["traffic", [], ["traffic"], "quota-events", "monitor"],
    [
      "admin",
      [
        "roles",
        "traffic",
        "notifications",
        "monitor",
        "subscriptions",
        "machines",
        "release-policies",
      ],
      [
        "monitor",
        "notifications",
        "release-policies",
        "machines",
        "subscriptions",
        "traffic",
        "roles",
      ],
      "monitor",
      "hosts",
    ],
    [
      "routing-read",
      ["routing"],
      ["routing", "routing/sources"],
      "routing",
      "subscriptions",
    ],
    ["deploy", ["artifacts"], ["artifacts"], "artifacts", "releases"],
    ["nodes", ["nodes"], ["nodes"], "nodes", "machines"],
    ["rules", [], [], null, "alerts"],
  ];
  for (const [permissions, menus, entries, landing, denied] of cases) {
    const name = "auth" + randomUUID().slice(0, 10);
    await call("/roles", {
      name,
      permissions: permissions.split(" "),
      groups: [group],
      menus,
    });
    const { key } = await call("/grants", { name, role: name });
    const q = await open(browser, key, "/");
    if (landing) await q.locator(expectContent(landing)).first().waitFor();
    else await q.getByText("此账号尚未分配菜单权限。").waitFor();
    assert.equal(q.url(), site + "/");
    assert.deepEqual(
      await links(q, rail),
      entries.map((k) => "/" + k),
    );
    if (landing === "quota-events")
      assert.equal(
        await q.locator(".context-tabs [aria-current]").getAttribute("href"),
        "/quota-events",
      );
    await q.keyboard.press("Meta+k");
    await q.locator(".commands").waitFor();
    const choices = await links(q, ".commands a");
    assert(!choices.some((h) => h.split("?")[0] === "/" + denied));
    await q.keyboard.press("Escape");
    await q.locator("dialog[open]").waitFor({ state: "hidden" });
    if (["monitor", "hosts"].includes(landing)) {
      const url = site + "/" + landing + "/" + host;
      await q.goto(url);
      await q.locator(".workbench-head").waitFor();
      assert.equal(await q.locator('a[href^="/' + denied + '/"]').count(), 0);
    }
    const reads = [];
    q.on("request", (r) => {
      if (r.url().startsWith(hub) && new URL(r.url()).pathname !== "/me")
        reads.push(new URL(r.url()).pathname);
    });
    await q.goto(site + "/" + denied);
    await q.getByRole("heading", { name: "无权访问此页面" }).waitFor();
    assert.deepEqual(reads, [], denied);
    await q.close();
    console.log(
      "PASS authorized union",
      permissions,
      menus.length,
      "menu filters, forbidden direct visit has zero business calls",
    );
  }
} finally {
  await browser.close();
}
