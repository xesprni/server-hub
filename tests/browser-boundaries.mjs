// Deliberately stub only /me or the release snapshot. Scoped pipeline identities
// cannot sign in interactively, and not all mutually exclusive states coexist.
import assert from "node:assert/strict";
import { launch, open, hub, site, admin, button } from "./console-browser.mjs";
const browser = await launch();
try {
  const p = await open(browser, admin, "/roles");
  await p.locator(".record-table").waitFor();
  let scope = "",
    display = false,
    menus = [];
  await p.route(hub + "/me", async (r) => {
    const response = await r.fetch();
    await r.fulfill({
      response,
      json: { ...(await response.json()), scope, menus, display },
    });
  });
  for (const [path, limited] of [
    ["display-grants", false],
    ["routing", true],
    ["routing/sources", true],
    ["subscriptions", true],
  ]) {
    scope = limited ? "app/demo" : "";
    const reads = [];
    const listener = (r) => {
      if (r.url().startsWith(hub + "/") && !r.url().endsWith("/me"))
        reads.push(new URL(r.url()).pathname);
    };
    p.on("request", listener);
    await p.goto(site + "/" + path);
    await p.getByRole("heading", { name: "无权访问此页面" }).waitFor();
    assert.deepEqual(reads, []);
    p.off("request", listener);
  }
  scope = "";
  menus = ["routing/sources"];
  await p.goto(site + "/routing/sources");
  await p.locator(".rt h1").waitFor();
  assert.equal(
    await p.locator('a[href="/routing"],a[href^="/routing?"]').count(),
    0,
  );
  await p.locator(".rt-strip").first().waitFor();
  const history = p.getByRole("button", { name: /^(历史与回滚|版本历史)$/ });
  assert.equal(await history.count(), 0);
  menus = ["routing"];
  await p.reload();
  await history.first().click();
  await p.waitForURL(
    (url) =>
      url.pathname === "/routing" && url.searchParams.get("tab") === "history",
  );
  console.log(
    "PASS source-only menu hides history, inherited menu opens history",
  );
  menus = ["releases"];
  let state,
    actor = "someone",
    exception = false;
  await p.route(hub + "/releases/32", async (r) =>
    r.fulfill({
      json: {
        id: 32,
        state,
        actor,
        artifact: 1,
        history: [{ task: 14 }],
        plan: {
          exception,
          settings: { service: "app", mode: exception ? "auto" : "approval" },
          targets: [{ host: "sample" }],
        },
        cursor: 0,
        scope: "app/demo",
      },
      headers: { "Access-Control-Allow-Origin": site },
    }),
  );
  for (const [status, count] of [
    ["pending", 2],
    ["exception_pending", 2],
    ["approved", 1],
    ["paused", 4],
    ["blocked", 3],
    ["unknown", 2],
    ["running", 0],
    ["success", 0],
    ["rejected", 0],
  ]) {
    exception = status === "exception_pending";
    state = exception ? "pending" : status;
    await p.goto(site + "/releases/32");
    await p.locator(".release-flow").waitFor();
    assert.equal(
      await p.locator("article .actions button").count(),
      count,
      status,
    );
    assert.equal(
      await button(p, "双人隔离核签").count(),
      Number(status === "unknown"),
    );
    if (status === "blocked")
      assert.equal(await button(p, "重试回滚").count(), 1);
    if (exception) assert.equal(await button(p, "批准恢复例外").count(), 1);
  }
  state = "pending";
  actor = "admin";
  exception = false;
  await p.reload();
  await p.locator(".release-flow").waitFor();
  assert.equal(await p.locator("article .actions button").count(), 0);
  console.log(
    "PASS controlled responses: pipeline scope, display disabled, source-only menu, 9 release variants and self-approval prevention",
  );
} finally {
  await browser.close();
}
