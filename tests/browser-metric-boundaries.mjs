// Synthetic bad historical fields and monitor unavailability; real host
// authorization, actual /usage, /metrics and /metrics/summary otherwise.
import assert from "node:assert/strict";
import {
  admin,
  button,
  call,
  host,
  hub,
  launch,
  open,
  site,
} from "./console-browser.mjs";
const browser = await launch();
try {
  const p = await open(browser, admin, "/hosts");
  const requests = [],
    errors = [];
  p.on("pageerror", (e) => errors.push(e.name));
  p.on("request", (r) => {
    if (r.url().startsWith(hub + "/usage?"))
      requests.push(new URL(r.url()).searchParams.get("host"));
  });
  const sample = (await call("/monitor-overview?host=" + host))[0];
  const other = (await call("/monitor-overview")).find(
    (h) => h.id !== host && h.at && h.asset,
  );
  assert(sample.at && other);
  const missing = {
    ...other,
    at: null,
    online: null,
    asset: { ...other.asset, currency: null },
  };
  await p.route(hub + "/monitor-overview", (r) =>
    r.fulfill({
      json: [
        missing,
        { ...sample, asset: { ...sample.asset, currency: "broken!" } },
      ],
      headers: { "Access-Control-Allow-Origin": site },
    }),
  );
  await p.goto(site + "/monitor");
  const list = p.locator(".fleet-list");
  await list.waitFor();
  assert.equal(await list.getByText(/币种未知/).count(), 2);
  const settings = button(p, "汇总与保留周期"),
    dialog = p.getByRole("dialog");
  await settings.click();
  const expected = await call("/usage?host=" + host);
  assert.equal(
    await dialog.locator("[name=retention]").inputValue(),
    String(expected.settings.retention),
  );
  assert.deepEqual(requests, [host]);
  await p.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  const unavailable = (status) => (r) =>
    r.fulfill({
      status,
      json: {},
      headers: { "Access-Control-Allow-Origin": site },
    });
  await p.route(hub + "/usage?*", unavailable(503), { times: 1 });
  await settings.click();
  await dialog.getByText(/填写空白项/).waitFor();
  for (const k of ["window", "retention"]) {
    const field = dialog.locator("[name=" + k + "]");
    assert.equal(await field.inputValue(), "");
    assert(!(await field.evaluate((input) => input.checkValidity())));
  }
  await button(dialog, "关闭").click();
  await dialog.waitFor({ state: "hidden" });
  await p.route(hub + "/usage?*", unavailable(403));
  await settings.click();
  await p.locator(".gate").waitFor();
  assert.equal(await dialog.count(), 0);
  assert(await p.evaluate(() => !sessionStorage.getItem("session")));
  assert.deepEqual(errors, []);
  console.log(
    "PASS missing/invalid currency, prefer reported host, missing values required, 403 resets authorization",
  );

  const q = await open(browser, admin, "/monitor/" + host);
  const hour = (Math.floor(Date.now() / 3600000) - 2) * 3600000;
  await q.clock.setFixedTime(hour + 30000);
  const untils = [];
  q.on("request", (r) => {
    if (r.url().startsWith(hub + "/metrics/summary?"))
      untils.push(+new URL(r.url()).searchParams.get("until"));
  });
  await button(q, "历史指标与小时汇总").click();
  const history = q.locator(".metric-history");
  await history.locator(".history-summary").waitFor();
  const until = hour + 3600000;
  await history
    .locator("[name=until]")
    .fill(new Date(until).toISOString().slice(0, 16));
  const rows = q.waitForResponse(
    (r) =>
      r.url().startsWith(hub + "/metrics?") &&
      new URL(r.url()).searchParams.get("until") === String(until / 1000),
  );
  await button(history, "查询").click();
  assert((await rows).ok());
  await history.locator("tbody tr").first().waitFor();
  assert.deepEqual(untils, [hour / 1000]);
  await q.clock.setFixedTime(until + 1000);
  await button(history, "下一页").click();
  await history
    .locator(".actions")
    .filter({ hasText: /2\s*\/\s*\d+/ })
    .waitFor();
  assert(await button(history, "返回上一页").isEnabled());
  assert.deepEqual(untils, [hour / 1000]);
  const next = q.waitForResponse((r) =>
    r.url().startsWith(hub + "/metrics/summary?"),
  );
  await button(history, "查询").click();
  assert((await next).ok());
  assert.deepEqual(untils, [hour / 1000, until / 1000]);
  console.log(
    "PASS UTC boundary frozen during pagination and advanced on explicit query",
  );
} finally {
  await browser.close();
}
