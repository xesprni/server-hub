import assert from "node:assert/strict";
import { buyer } from "./service-fixture.mjs";
import {
  launch,
  portal,
  watch,
  button,
  admin,
  open,
  site,
  fill,
} from "./portal-browser.mjs";
import { hub } from "./console-browser.mjs";
import { execFileSync } from "node:child_process";

const browser = await launch();
try {
  const {
    p,
    uid,
    orders: [oid],
  } = await buyer(browser, "zh-CN", false);
  const clean = watch(p, [503]);
  await p.addInitScript(() => {
    window.visible = (show) => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: !show,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });
  let reads = 0,
    inFlight = 0,
    peak = 0;
  await p.route("**/api/services?*", async (r) => {
    reads++;
    peak = Math.max(peak, ++inFlight);
    await new Promise((ok) => setTimeout(ok, 240));
    inFlight--;
    if (reads === 1)
      return r.fulfill({ status: 503, json: { code: "UNAVAILABLE" } });
    await r.continue();
  });
  await p.route("**/api/orders?status=paid", (r) =>
    r.fulfill({ json: [{ id: oid, job: "ready" }] }),
  );
  await p.goto(portal + "/services");
  await button(p, "重试").click();
  await p.locator(".service").waitFor();
  await p.evaluate(() => window.visible(false));
  await p.waitForTimeout(4200);
  assert.equal(reads, 2);
  await p.evaluate(() => {
    window.visible(true);
    window.visible(true);
  });
  await p.waitForTimeout(650);
  assert.equal(reads, 3);
  assert.equal(peak, 1);
  const detail = portal + "/api/orders/" + oid;
  let polls = 0;
  await p.route(detail, async (r) => {
    polls++;
    const res = await r.fetch();
    await r.fulfill({
      response: res,
      json: {
        ...(await res.json()),
        payment: polls === 1 ? "canceling" : "canceled",
        status: polls === 1 ? "pending" : "canceled",
      },
    });
  });
  await p.route(
    "**/api/orders?status=&*",
    (r) => r.fulfill({ status: 503, json: { code: "UNAVAILABLE" } }),
    { times: 1 },
  );
  await p.goto(portal + "/finance");
  await button(p, "重试").click();
  await p.locator(".order-line").first().click();
  await p.locator(".sheet [data-status=pending]").waitFor();
  await p.evaluate(() => window.visible(false));
  await p.waitForTimeout(1450);
  assert.equal(polls, 1);
  await p.evaluate(() => window.visible(true));
  await p.locator(".sheet [data-status=canceled]").waitFor();
  assert.equal(polls, 2);
  await p.unroute("**/api/services?*");
  await p.route("**/api/services?*", async (r) => {
    const res = await r.fetch();
    const [row] = await res.json();
    await r.fulfill({
      response: res,
      json: [
        ["active", 79],
        ["soon", 80],
        ["over", 100],
        ["expired", 0],
      ].map(([status, used]) => ({
        ...row,
        id: crypto.randomUUID(),
        status,
        quota: "100",
        used: String(used),
      })),
    });
  });
  await p.goto(portal + "/services");
  await p.locator(".service").nth(3).waitFor();
  assert.deepEqual(
    await p
      .locator(".measure [role=progressbar]")
      .evaluateAll((ns) => ns.map((n) => n.dataset.fill)),
    ["blue", "amber", "red", "blue"],
  );
  assert.deepEqual(await p.locator(".segmented b").allTextContents(), [
    "4",
    "1",
    "1",
    "1",
    "1",
  ]);
  await p.locator(".segmented button").nth(3).click();
  assert.equal(await p.locator(".service").count(), 1);
  clean();
  console.log(
    "PASS hidden service and cancel polling, visible restart, local retries and serialization",
  );
  const rid = execFileSync(
    "python3",
    ["tests/shop_browser_fixture.py", uid, "review"],
    { encoding: "utf8" },
  ).trim();
  const a = await open(browser, admin, "/commerce/customers");
  const verify = watch(a);
  await a.locator("[data-shop-tab=orders]").click();
  await a.locator('[data-order="' + rid + '"]').click();
  await a.locator("[data-resolution=refund_post]").click();
  const input = a.locator(".commerce-body input[inputmode=decimal]");
  assert.equal(await input.inputValue(), "3.75");
  assert(!(await input.isEditable()));
  await fill(a, "external_id", "   ref_42    ");
  await fill(a, "evidence", "review");
  await fill(a, "reason", "check");
  await a.locator(".commerce-body input[type=checkbox]").check();
  const posted = a.waitForRequest(
    (r) =>
      r.url() === hub + "/commerce/orders/" + rid + "/propose" &&
      r.method() === "POST",
  );
  await a.locator(".commerce-body button[type=submit]").click();
  const body = (await posted).postDataJSON();
  assert.equal(body.external_id, "ref_42");
  assert.equal(body.observed, "375");
  await a.locator(".commerce-body").waitFor({ state: "detached" });
  verify();
  const wise = execFileSync(
    "python3",
    ["tests/shop_browser_fixture.py", uid, "wise"],
    { encoding: "utf8" },
  ).trim();
  const w = await open(browser, admin, "/commerce/customers");
  const checkWise = watch(w, [409]);
  await w.locator("[data-shop-tab=orders]").click();
  await w.locator('[data-order="' + wise + '"]').click();
  await w.locator("[data-resolution=refund_post]").click();
  const card = w.locator(".commerce-body");
  const amount = card.locator("input[inputmode=decimal]");
  assert.match(
    await card.locator("[data-tolerance]").innerText(),
    /20%.*1 美元.*100 美元.*2\.75.*4\.75/,
  );
  const bound = card.locator('[name="external_id"]');
  assert.equal(await bound.inputValue(), "302");
  assert(!(await bound.isEditable()));
  await fill(w, "evidence", "review");
  await fill(w, "reason", "check");
  await card.locator("input[type=checkbox]").check();
  const submit = card.locator("button[type=submit]");
  for (const [n, disabled] of [
    ["2.74", true],
    ["2.75", false],
    ["4.76", true],
    ["4.75", false],
  ]) {
    await amount.fill(n);
    assert.equal(await submit.isDisabled(), disabled);
  }
  // An operator may receive new evidence after the drawer was opened.
  const endpoint = hub + "/commerce/orders/" + wise + "/propose";
  for (const [code, notice] of [
    ["return_evidence", "金额超出容限"],
    ["return_conflict", "金额与银行借记记录不符"],
    ["", "记录已变更"],
  ]) {
    await w.route(endpoint, (r) =>
      r.request().method() === "POST"
        ? r.fulfill({ status: 409, json: { code } })
        : r.continue(),
    );
    await submit.click();
    await card.locator("[role=alert]").filter({ hasText: notice }).waitFor();
    await w.unroute(endpoint);
  }
  checkWise();
  console.log(
    "PASS Wise inclusive bounds and distinct evidence, conflict and stale errors",
  );
  console.log(
    "PASS locked non-bank refund amount, trimmed reference and real proposal",
  );
} finally {
  await browser.close();
}
