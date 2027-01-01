import assert from "node:assert/strict";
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
  json,
} from "./portal-browser.mjs";
import { clean } from "./console-browser.mjs";
const { MAKER, CHECKER } = process.env;
assert(MAKER && CHECKER && MAKER !== CHECKER);
const b = await launch();
const by = (p, name, value) =>
  p.locator("[" + name + "=" + JSON.stringify(value) + "]");
const wait = async (p, value) =>
  by(p, "data-state", value).waitFor({ timeout: 18000 });
const sim = async (p, v) => by(p, "data-scenario", v).click();
const order = async (p, name) => {
  await by(p, "data-channel", name).click();
  await p.locator("[data-place]").click();
  await p.waitForURL(/\/payment\//);
  return new URL(p.url()).pathname.split("/").at(-1);
};
async function save(p, text) {
  const d = p.locator(".commerce-body");
  await fill(d, "reason", "Reconcile isolated order");
  await button(d, text).click();
  await d.waitFor({ state: "detached" });
}
try {
  const p = await b.newPage({
    locale: "zh-CN",
    reducedMotion: "reduce",
    viewport: { width: 1440, height: 900 },
  });
  const check = watch(p),
    who = await register(p);
  const catalog = await json("/products"),
    sku = catalog.find((i) => i.routing);
  const place = () => p.goto(portal + "/products/" + sku.slug);
  const fund = async (n) => {
    await p.goto(portal + "/finance");
    await p.locator("[data-fund]").click();
    await fill(p, "amount", n);
    await p.locator(".fund button.take").click();
  };
  await fund("2.51");
  await order(p, "stripe");
  await sim(p, "tamper");
  await p.locator(".simulation p[role=status]").waitFor();
  await sim(p, "replay");
  await wait(p, "fulfilled");
  await p.goto(portal + "/finance");
  assert.match(await p.locator(".balance-card strong").innerText(), /2\.51/);
  assert.equal(await p.locator(".order-line").count(), 1);
  await p.locator(".order-line").first().click();
  await button(p, "打印收据").waitFor();
  await p.emulateMedia({ media: "print" });
  assert((await p.pdf({ format: "A4" })).byteLength > 1000);
  await p.emulateMedia({ media: "screen" });
  await p.keyboard.press("Escape");
  await button(p, "余额明细").click();
  await p.locator(".history select").selectOption("topup");
  await p.locator(".entry").waitFor();
  console.log(
    "PASS hosted-card simulation, signed replay, credit, statement and printable receipt",
  );
  await place();
  const add = by(p, "data-add", sku.slug);
  await add.click();
  const sheet = p.locator("dialog.sheet");
  await sheet.locator(".cart-line").waitFor();
  await button(sheet, "增加一件").click();
  await sheet.getByText("2", { exact: true }).waitFor();
  await button(sheet, "减少一件").click();
  await sheet.getByText("1", { exact: true }).waitFor();
  await p.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  assert(await add.evaluate((el) => el === document.activeElement));
  await button(p, "购物车").click();
  await sheet.locator(".take").click();
  await by(p, "data-channel", "crypto").click();
  await p.getByRole("switch").check();
  const coins = p.locator(".coins select");
  await coins.nth(0).selectOption("USDT");
  await coins.nth(1).selectOption("Arbitrum");
  const oid = await order(p, "crypto");
  await p.locator("svg.code-box").waitFor();
  assert.match(await p.locator(".coin-pay strong").innerText(), /Arbitrum/);
  await sim(p, "confirming");
  await wait(p, "processing");
  await sim(p, "success");
  await wait(p, "fulfilled");
  await p.locator('a[href="/services"].primary').click();
  await p.locator(".service [data-renew]").waitFor();
  const date = await p.locator(".service .shop-row strong").innerText();
  console.log(
    "PASS focus return, cart quantity, lock quote, QR, split payment, confirmation, activation",
  );
  const a = await open(b, admin, "/commerce/customers"),
    adminCheck = watch(a);
  assert.equal(await a.locator(".nav-rail nav a").count(), 14);
  assert(
    await a
      .locator(".rail-scroll")
      .evaluate((n) => n.scrollHeight === n.clientHeight),
  );
  await a.locator(".commerce-row").filter({ hasText: who.email }).click();
  await button(a, "余额调账").click();
  await fill(a, "amount", "150.00");
  await save(a, "确认 · 余额调账");
  await p.locator("[data-renew]").click();
  await order(p, "balance");
  await wait(p, "fulfilled");
  await p.goto(portal + "/services");
  await p.locator(".service").waitFor();
  assert.equal(await p.locator(".service").count(), 1);
  assert.notEqual(
    await p.locator(".service .shop-row strong").innerText(),
    date,
  );
  console.log(
    "PASS scoped adjustment, balance renewal extends exactly one service",
  );
  await place();
  await by(p, "data-buy", sku.slug).click();
  await p.getByRole("switch").check();
  const second = await order(p, "stripe");
  assert.notEqual(second, oid);
  await sim(p, "success");
  await wait(p, "fulfilled");
  await by(a, "data-shop-tab", "orders").click();
  await by(a, "data-order", second).click();
  await by(a, "data-op", "refund").click();
  await save(a, "确认 · 按原比例退款");
  await p.reload();
  await wait(p, "refunded");
  await a.goto(site + "/commerce/channels");
  await by(a, "data-channel", "stripe").click();
  assert.equal(await a.locator("input[name=credential]").inputValue(), "");
  await fill(a, "poll_seconds", "18");
  await save(a, "保存通道");
  await by(a, "data-channel", "stripe").click();
  assert.equal(await a.locator("input[name=poll_seconds]").inputValue(), "18");
  await a.keyboard.press("Escape");
  console.log(
    "PASS 14-item console, split refund and versioned write-only channel settings",
  );
  await fund("7.65");
  const wise = await order(p, "wise");
  await p.locator(".transfer").waitFor();
  const ref = await p.locator(".transfer bdi").first().innerText();
  assert.match(ref, /^[A-Z0-9]{16}$/);
  await sim(p, "manual");
  await wait(p, "review");
  await p.locator(".payment svg.lucide-clock-3.outcome").waitFor();
  for (const key of [MAKER, CHECKER]) {
    const q = await open(b, key, "/commerce/customers"),
      done = watch(q);
    await by(q, "data-shop-tab", "wise").click();
    await by(q, "data-order", wise).click();
    if (key === MAKER) {
      await by(q, "data-op", "propose").click();
      for (const [k, v] of Object.entries({
        transaction: crypto.randomUUID(),
        evidence: "SAMPLE",
        reference: ref,
        recipient: "demo-usd",
        amount: "7.65",
      }))
        await fill(q, k, v);
      await save(q, "确认 · 录入到账凭证");
      await by(q, "data-order", wise).click();
      await q.getByText("等待另一位复核人", { exact: false }).waitFor();
      assert.equal(await by(q, "data-op", "approve").count(), 0);
    } else {
      await by(q, "data-op", "approve").click();
      await save(q, "确认 · 复核放行");
    }
    done();
    await q.close();
  }
  await wait(p, "fulfilled");
  console.log(
    "PASS Wise reference, evidence, distinct approver and verified receipt",
  );
  await fund("0.75");
  const openId = await order(p, "wise");
  await p.goto(portal + "/finance");
  await by(p, "data-order", openId).click();
  await p.getByRole("link", { name: "继续支付", exact: true }).click();
  await wait(p, "pending");
  await sim(p, "timeout");
  await wait(p, "expired");
  await fund("3.17");
  const cancelId = await order(p, "stripe");
  await p.locator("[data-scenario=success]").waitFor();
  await p.goto(portal + "/finance");
  await by(p, "data-order", cancelId).click();
  await button(p, "取消订单").click();
  await button(p, "确认取消").click();
  await p.locator(".sheet [data-status=canceled]").waitFor();
  await p.keyboard.press("Escape");
  await fund("2.01");
  await order(p, "stripe");
  await sim(p, "failure");
  await wait(p, "failed");
  assert((await clean(p)) && (await clean(a)));
  adminCheck();
  check();
  console.log(
    "PASS resume, cancellation, timeout and failure with no unexpected browser errors",
  );
} finally {
  await b.close();
}
