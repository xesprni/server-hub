// Real reads on a disposable Hub. Force only delayed responses and revocation.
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
  const page = "/traffic?view=reports";
  const reports = hub + "/traffic/reports";
  const reads = [];
  p.on("request", (r) => {
    if (r.method() === "GET" && r.url().startsWith(reports))
      reads.push(r.url());
  });
  const get = (url) =>
    p.waitForResponse((r) => r.url() === url && r.request().method() === "GET");
  const refresh = () => p.locator(".topbar .btn-icon").last().click();
  const resume = () =>
    p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const input = p.locator('input[name="node"]');
  const loaded = async (url, fn) => {
    const [r] = await Promise.all([get(url), fn()]);
    assert.equal(r.status(), 200);
    await r.finished();
  };
  await loaded(reports, () => p.goto(site + page + "&node=%20%20&before="));
  for (const empty of ["", "  "]) {
    await input.fill(empty);
    await loaded(reports, () => input.press("Enter"));
    assert.equal(p.url(), site + page);
  }
  const firstReads = reads.length;
  for (const id of [
    "0",
    "-1",
    "1.3",
    "01",
    "1e2",
    "not-a-number",
    "9223372036854775808",
  ]) {
    await input.fill(id);
    await button(p, "查询").click();
    await p.getByRole("alert").waitFor();
    assert.equal(await input.getAttribute("aria-invalid"), "true");
  }
  for (const bad of [
    "node=-1",
    "before=x",
    "before=0",
    "node=01",
    "node=1&node=2",
    "before=99999999999999999999",
  ]) {
    await p.goto(site + page + "&" + bad);
    await p.getByRole("alert").waitFor();
    assert.equal(await p.locator("tbody tr").count(), 0);
  }
  assert.equal(reads.length, firstReads);
  const data = await call("/traffic/reports");
  const node = data.at(-1).node;
  const expected = reports + "?node=" + node;
  await input.fill(String(node));
  await loaded(expected, () => button(p, "查询").click());
  const last = (await call("/traffic/reports?node=" + node)).at(-1);
  await loaded(expected + "&before=" + last.id, () =>
    p.locator(".actions a").filter({ hasText: "下一页" }).click(),
  );
  assert.equal(new URL(p.url()).searchParams.get("node"), String(node));
  await input.fill("");
  await loaded(reports, () => button(p, "查询").click());
  assert.equal(p.url(), site + page);
  for (const url of reads) {
    for (const [k, v] of new URL(url).searchParams) {
      assert(["node", "before"].includes(k));
      assert.match(v, /^[1-9]\d*$/);
    }
  }
  console.log(
    "PASS clean reports query, blank/whitespace, 13 invalid forms or links, numeric cursor and clear",
  );

  await input.fill("772");
  for (const fn of [resume, refresh]) {
    await loaded(reports, fn);
    assert.equal(await input.inputValue(), "772");
  }
  await p.goto(site + "/notifications?view=channels");
  const select = p.locator(".workspace select");
  await p.locator(".channels").waitFor();
  assert.notEqual(await select.inputValue(), host);
  const channel = hub + "/channels?host=" + host;
  await loaded(channel, () => select.selectOption(host));
  for (const fn of [resume, refresh]) {
    await loaded(channel, fn);
    assert.equal(await select.inputValue(), host);
  }
  console.log(
    "PASS manual refresh and visibility return re-read both views without resetting user input",
  );

  let signal, release;
  const started = new Promise((r) => (signal = r)),
    wait = new Promise((r) => (release = r));
  await p.route(
    channel,
    async (route) => {
      signal();
      await wait;
      await route.fulfill({
        json: { inbox: false, smtp_configured: true, independent: [] },
        headers: { "Access-Control-Allow-Origin": site },
      });
    },
    { times: 1 },
  );
  await refresh();
  await started;
  const other = await select.locator("option").first().getAttribute("value");
  const sibling = await select.locator("option").first().innerText();
  const next = other ?? sibling;
  await loaded(hub + "/channels?host=" + next, () => select.selectOption(next));
  await p.locator(".channels > div:first-child .configured").waitFor();
  release();
  await p.waitForTimeout(180);
  assert.equal(await select.inputValue(), next);
  assert(
    await p.locator(".channels > div:first-child .configured").isVisible(),
  );
  await p.route(hub + "/channels?*", (r) =>
    r.fulfill({
      status: 403,
      json: {},
      headers: { "Access-Control-Allow-Origin": site },
    }),
  );
  await resume();
  await p.locator(".gate").waitFor();
  assert.equal(await p.locator(".channels").count(), 0);
  assert(await p.evaluate(() => !sessionStorage.getItem("session")));
  console.log(
    "PASS superseded responses ignored, channel access loss clears the session",
  );
} finally {
  await browser.close();
}
