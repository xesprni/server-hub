import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  launch,
  portal,
  register,
  watch,
  fill,
  button,
  admin,
  site,
  open,
  submit,
  call,
} from "./portal-browser.mjs";
import { hub } from "./console-browser.mjs";
const { MAKER, CHECKER, P2_EVIDENCE } = process.env;
assert(MAKER && CHECKER && MAKER !== CHECKER);
const browser = await launch();
const fixture = (uid, action) =>
  execFileSync("python3", ["tests/shop_browser_fixture.py", uid, action], {
    encoding: "utf8",
  }).trim();
const row = (p, oid) => p.locator('[data-order="' + oid + '"]');
async function review(key, oid, action) {
  const p = await open(browser, key, "/commerce/customers");
  const verify = watch(p);
  await p.locator("[data-shop-tab=orders]").click();
  await row(p, oid).click();
  let submitted = 0;
  p.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/commerce/orders/"))
      submitted++;
  });
  const form = p.locator(".commerce-body form");
  await p.locator("[data-resolution=" + action + "]").click();
  if (action === "close_returned")
    await fill(form, "external_id", "proof-of-return");
  await fill(form, "evidence", "external-record");
  await fill(form, "reason", "Independent confirmation");
  await form.locator("[type=checkbox]").check();
  await form.evaluate((f) => {
    f.requestSubmit();
    f.requestSubmit();
  });
  await form.waitFor({ state: "detached" });
  assert.equal(submitted, 1);
  if (action !== "approve") {
    await row(p, oid).click();
    await p.locator(".commerce-body h3").waitFor();
    assert.equal(await p.locator("[data-resolution=approve]").count(), 0);
  }
  verify();
  await p.close();
}
try {
  const p = await browser.newPage({ locale: "zh-CN" });
  const verify = watch(p, [401, 503]);
  const user = await register(p);
  const uid = (await p.request.get(portal + "/api/me").then((r) => r.json()))
    .id;
  await p.goto(portal + "/finance?tab=ledger");
  await p.locator("[data-fund]").click();
  const choices = p.locator(".presets button");
  await choices.last().waitFor();
  assert.deepEqual(await choices.allInnerTexts(), [
    "$10",
    "$25",
    "$50",
    "$100",
  ]);
  await choices.nth(1).press("Enter");
  assert.equal(await p.locator(".fund input").inputValue(), "25");
  if (P2_EVIDENCE)
    await p.locator(".fund").screenshot({ path: P2_EVIDENCE + "/amounts.png" });
  await p.keyboard.press("Escape");
  assert.equal(new URL(p.url()).searchParams.get("tab"), "ledger");
  const toggle = button(p, "切换明暗外观");
  for (let i = 0; i < 2; i++) {
    const before = await p.locator("html").getAttribute("data-theme");
    await toggle.click();
    await p.waitForFunction(
      (t) => document.documentElement.dataset.theme !== t,
      before,
    );
    assert(
      !(await p.evaluate(() =>
        document
          .getAnimations()
          .some(
            (x) =>
              x instanceof CSSTransition && x.transitionProperty === "color",
          ),
      )),
    );
  }
  const oid = fixture(uid, "review");
  await review(MAKER, oid, "refund_void");
  await review(CHECKER, oid, "approve");
  const after = await call("/commerce/orders/" + oid);
  assert.equal(after.status, "fulfilled");
  assert.equal(after.refunds[0].state, "failed");
  assert.equal(after.resolutions.length, 1);
  await p.goto(portal + "/finance");
  await p.locator(".balance-card strong").getByText(/3\.75/).waitFor();
  console.log(
    "PASS independent refund release, simultaneous submit fence, funding shortcuts and preserved ledger",
  );
  await p.goto(portal + "/checkout?fund=120");
  await p.locator("[data-channel=crypto]").click();
  await p.locator("[data-place]").click();
  await p.locator(".code-box").waitFor();
  const path = new URL(p.url()).pathname;
  const pid = path.split("/").at(-1);
  await p.locator("[data-scenario=wrong_chain]").click();
  await p.locator("[data-state=review]").waitFor({ timeout: 15000 });
  await review(MAKER, pid, "close_returned");
  await review(CHECKER, pid, "approve");
  assert.equal((await call("/commerce/orders/" + pid)).status, "canceled");
  console.log(
    "PASS anomalous payment returned, two-person closure and order history",
  );
  const a = await open(browser, admin, "/commerce/channels");
  await a.locator("[data-channel=wise]").waitFor();
  assert.notEqual(
    await a.locator("h1").innerText(),
    await a.locator(".commerce h2").innerText(),
  );
  assert(
    await a
      .locator(".method-title")
      .evaluateAll(
        (nodes) =>
          nodes.length === 4 &&
          nodes.every(
            (n) =>
              getComputedStyle(n).display === "inline-flex" &&
              getComputedStyle(n).alignItems === "center",
          ),
      ),
  );
  if (P2_EVIDENCE)
    await a
      .locator(".commerce")
      .screenshot({ path: P2_EVIDENCE + "/channels.png" });
  await a.locator("[data-channel=stripe]").click();
  const merchant = a.locator("[name=merchant]");
  const orig = await merchant.inputValue();
  await merchant.fill("changed");
  assert.equal(await a.locator("input[type=password]:required").count(), 2);
  await merchant.fill(orig);
  await fill(a, "credential", crypto.randomUUID());
  assert.equal(await a.locator("[name=verifier]:required").count(), 1);
  await fill(a, "credential", "");
  await fill(a, "reason", "verify denial");
  let checks = 0;
  a.on("request", (r) => {
    if (r.url() === hub + "/me") checks++;
  });
  await a.route(
    hub + "/commerce/channels",
    (r) =>
      r.fulfill({
        status: 403,
        headers: { "Access-Control-Allow-Origin": site },
        json: {},
      }),
    { times: 1 },
  );
  await button(a, "保存通道").click();
  await a.locator(".commerce-body [role=alert]").waitFor();
  assert(checks && (await a.locator(".workspace").count()));
  await a.keyboard.press("Escape");
  await a.goto(site + "/commerce/customers");
  await a.locator(".commerce-row svg").first().waitFor();
  await a.locator("[data-shop-tab=orders]").click();
  await row(a, oid).click();
  await a.locator("[data-op=refund]").click();
  await fill(a, "amount", "3.76");
  assert(await a.locator(".commerce-body [type=submit]").isDisabled());
  await fill(a, "amount", "3.75");
  assert.match(await a.locator(".split-preview").innerText(), /银行卡.*3\.75/);
  await fill(a, "reason", "test conflict");
  for (const [code, text] of Object.entries({
    insufficient_funds: "可用余额不足",
    refund_limit: "超过可退余额",
    full_refund: "只能全额",
    external_share: "外部款项",
    renewal_conflict: "续费",
    duplicate_transfer: "流水已使用",
  })) {
    await a.route(
      hub + "/commerce/orders/" + oid + "/refund",
      (r) =>
        r.fulfill({
          status: 409,
          headers: { "Access-Control-Allow-Origin": site },
          json: { code },
        }),
      { times: 1 },
    );
    await a.locator(".commerce-body [type=submit]").click();
    await a
      .locator(".commerce-body [role=alert]")
      .filter({ hasText: text })
      .waitFor();
  }
  await a.route(
    hub + "/commerce/orders/" + oid + "/refund",
    (r) =>
      r.fulfill({
        status: 401,
        headers: { "Access-Control-Allow-Origin": site },
        json: {},
      }),
    { times: 1 },
  );
  await a.locator(".commerce-body [type=submit]").click();
  await a.locator(".gate").waitFor();
  console.log(
    "PASS channel labels, credential replacement, refundable limit, six conflict codes, 403 recheck and 401 logout",
  );
  const latest = await call("/commerce/orders/" + pid);
  let inFlight = 0,
    peak = 0,
    phase = 0,
    settled = false,
    refreshed = false;
  const detail = portal + "/api/orders/" + pid;
  await p.route(detail, async (r) => {
    peak = Math.max(peak, ++inFlight);
    await new Promise((ok) => setTimeout(ok, phase === 0 ? 1900 : 100));
    inFlight--;
    const k = phase++;
    if (k === 2)
      return r.fulfill({ status: 503, json: { code: "UNAVAILABLE" } });
    if (k >= 3) settled = true;
    return r.fulfill({
      json: {
        ...latest,
        quote: {
          uri: "sandbox:test",
          address: "test",
          atoms: "1000000",
          decimals: 6,
          url: "https://checkout.stripe.com/session",
        },
        quote_until: new Date(Date.now() + 60000),
        payment: k >= 3 ? "canceled" : "canceling",
        status: k >= 3 ? "canceled" : "pending",
      },
    });
  });
  p.on("request", (r) => {
    if (r.url() === portal + "/api/wallet" && settled) refreshed = true;
  });
  await p.goto(portal + path);
  await p.locator("[data-state=pending]").waitFor();
  assert.equal(
    await p
      .locator(
        ".code-box,.coin-pay,.transfer,a[href^='https://checkout.stripe.com/']",
      )
      .count(),
    0,
  );
  await p.goto(portal + "/finance?order=" + pid);
  await p.locator(".receipt").waitFor();
  assert.equal(await p.locator('.receipt a[href*="/payment/"]').count(), 0);
  const refreshedList = p.waitForResponse((r) =>
    r.url().startsWith(portal + "/api/orders?"),
  );
  await button(p, "重试").click();
  await p.locator(".receipt [data-status=canceled]").waitFor();
  await refreshedList;
  assert(refreshed && peak === 1);
  await p.unroute(detail);
  console.log(
    "PASS canceling suppresses payment links, serial requests, retry and terminal-first wallet refresh",
  );
  await p.goto(portal + "/products");
  await p.locator("[data-add]").first().click();
  await p.locator(".cart-line").first().waitFor();
  fixture(uid, "legacy");
  await button(p.locator("dialog.sheet"), "增加一件").click();
  await p.locator("dialog.sheet").waitFor({ state: "detached" });
  await p.goto(portal + "/cart");
  for (let n = 0; n < 2; n++) {
    await p.locator('a[href="/auth?next=cart"]').waitFor();
    await p.reload();
  }
  await button(p, "购物车").click();
  await p.locator('dialog.sheet a[href="/auth?next=cart"]').waitFor();
  await p.keyboard.press("Escape");
  await p.locator('a[href="/auth?next=cart"]').click();
  await fill(p, "email", user.email);
  await fill(p, "password", user.secret);
  await submit(p);
  await p.waitForURL(portal + "/cart");
  await p.locator(".cart-line").waitFor();
  verify();
  console.log(
    "PASS legacy cookie ends sheet, stable guest cart and return after real sign-in",
  );
} finally {
  await browser.close();
}
