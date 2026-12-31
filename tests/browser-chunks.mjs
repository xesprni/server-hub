// Use the production build: replace only selected asset responses. No mocked API.
import assert from "node:assert/strict";
import { admin, button, host, launch, open, site } from "./console-browser.mjs";

const browser = await launch();
const path = "/monitor/" + host;
const events = [];
try {
  const p = await open(browser, admin, "/hosts");
  p.on("pageerror", (e) => events.push(e.name));
  const failure = p.locator(".state-panel[role=alert]");
  const retry = button(failure, "重试加载");
  const visit = async (url, name, ext = "js", offline = false) => {
    const seen = [];
    let down = true;
    const pattern = new RegExp(
      "/assets/" + name + "-[^/]+\\." + ext + "(?:\\?.*)?$",
    );
    await p.route(pattern, (r) => {
      seen.push(new URL(r.request().url()).search);
      if (down)
        return offline
          ? r.abort("internetdisconnected")
          : r.fulfill({ status: 404, body: "missing" });
      return r.continue();
    });
    await p.goto(site + url);
    return {
      seen,
      recover: () => {
        down = false;
      },
      end: () => p.unroute(pattern),
    };
  };
  const startTime = () => p.evaluate(() => performance.timeOrigin);
  async function restore(test, selector) {
    await retry.waitFor();
    assert(await p.locator(".nav-rail").isVisible());
    assert(await button(failure, "刷新页面").isVisible());
    const before = await startTime();
    test.recover();
    await retry.click();
    await p.locator(selector).first().waitFor();
    assert.equal(await startTime(), before);
    assert.equal(await failure.count(), 0);
    assert(
      test.seen.some((query) => query.includes("retry=")),
      JSON.stringify(test.seen),
    );
    await test.end();
  }
  for (const [name, url, selector, ext] of [
    ["overview", "/monitor", ".fleet-list"],
    ["overview", "/monitor", ".fleet-list", "css"],
    ["HostWorkbench", path, ".workbench-head"],
    ["monitor", path, ".chart-stage"],
    ["host", "/hosts/" + host, ".ops-grid"],
    ["Channels", "/notifications?view=channels", ".channels"],
    ["Reports", "/traffic?view=reports", ".data-table"],
    ["DisplayAccess", "/display-grants", ".workspace .panel"],
    ["Billing", "/billing", ".billing-table"],
    ["Alerts", "/alerts", ".interactive"],
    ["detail", "/subscriptions/" + process.env.TEST_SUB, "article .actions"],
    ["records", "/roles", ".record-table"],
    ["Routing", "/routing", ".rt-title"],
  ]) {
    const test = await visit(url, name, ext, name === "monitor");
    if (name === "overview" && !ext) {
      await retry.click();
      await p.waitForFunction(
        () =>
          document.querySelector(".state-panel[role=alert]") &&
          performance
            .getEntriesByType("resource")
            .some((e) => e.name.includes("retry=")),
      );
    }
    await restore(test, selector);
    console.log("PASS retry", name, ext ?? "js");
  }
  for (const output of [false, true]) {
    const test = await visit("/roles", "forms", "js", output);
    const search = p.locator(".toolbar input");
    await search.fill("observer");
    await button(p.locator(".record-table"), output ? "查看" : "编辑")
      .first()
      .click();
    await p.locator("dialog .state-panel").waitFor();
    assert.equal(await search.inputValue(), "observer");
    await restore(
      test,
      output ? "dialog .record-fields" : "dialog input[name=name]",
    );
    if (!output) {
      assert(
        (await p.locator("dialog [name=permissions]").inputValue()).includes(
          "monitor",
        ),
      );
      assert.equal(
        await p.locator("dialog input[name=name]").inputValue(),
        "observer",
      );
    }
    await p.keyboard.press("Escape");
    await p.locator("dialog").waitFor({ state: "hidden" });
    assert.equal(await search.inputValue(), "observer");
    console.log("PASS independent overlay", output ? "Output" : "Editor");
  }
  const history = await visit(path, "History");
  await p.locator(".chart-stage").first().waitFor();
  const range = p.locator(".range-scroll button").nth(2);
  await range.click();
  await button(p, "历史指标与小时汇总").click();
  await p.locator("dialog .state-panel").waitFor();
  assert.equal(await range.getAttribute("aria-pressed"), "true");
  await restore(history, "dialog .history-summary");
  await p.keyboard.press("Escape");
  assert.equal(await range.getAttribute("aria-pressed"), "true");
  const tab = await visit(path, "monitor");
  await retry.waitFor();
  await p.locator('.host-workbench nav a[href^="/hosts/"]').click();
  await p.locator(".ops-grid").waitFor();
  tab.recover();
  await p.locator('.host-workbench nav a[href^="/monitor/"]').first().click();
  await p.locator(".chart-stage").first().waitFor();
  await tab.end();
  const reload = await visit("/roles", "records");
  await retry.waitFor();
  reload.recover();
  const initial = await startTime();
  await button(failure, "刷新页面").click();
  await p.locator(".record-table").waitFor();
  assert.notEqual(await startTime(), initial);
  await reload.end();
  const session = await visit("/monitor", "overview");
  await retry.waitFor();
  await p.locator(".nav-footer button").click();
  await button(p, "确认执行").click();
  await p.locator(".gate").waitFor();
  assert.equal(await failure.count(), 0);
  session.recover();
  await p.locator("input[name=key]").fill(admin);
  await p.locator(".gate .btn-primary").click();
  await p.locator(".fleet-list").waitFor();
  await session.end();
  const en = await open(browser, admin, "/roles", 984, "dark", "en");
  en.on("pageerror", (e) => events.push(e.name));
  await en.route("**/assets/Reports-*.js", (r) =>
    r.abort("internetdisconnected"),
  );
  await en.goto(site + "/traffic?view=reports");
  const card = en.locator(".state-panel[role=alert]");
  await button(card, "Retry loading").waitFor();
  assert(await button(card, "Refresh page").isVisible());
  await en.locator('.nav-rail a[href="/hosts"]').click();
  await en.locator(".record-table").waitFor();
  assert.deepEqual(events, []);
  console.log(
    "PASS history isolation, tab recovery, explicit reload, new session, English error and navigation",
  );
} finally {
  await browser.close();
}
