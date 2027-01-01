// No routing mocks. Both decisions go through the actual operator forms.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  launch,
  register,
  portal,
  watch,
  open,
  fill,
  call,
} from "./portal-browser.mjs";
import { hub } from "./console-browser.mjs";

const { MAKER, CHECKER } = process.env;
assert(MAKER && CHECKER && MAKER !== CHECKER);
const browser = await launch();
try {
  const user = await browser.newPage({ locale: "zh-CN" });
  await register(user);
  const uid = (await (await user.request.get(portal + "/api/me")).json()).id;
  const fixture = (op) =>
    execFileSync("python3", ["tests/wise_manual_fixture.py", uid, op], {
      encoding: "utf8",
    }).trim();
  const [oid, bound] = JSON.parse(fixture("setup"));
  const initial = fixture("snapshot");
  assert.equal(initial, "0|750|4|0|0");
  const path = "/commerce/orders/" + oid;
  const detail = () => call(path, undefined, MAKER);
  const before = await detail();
  assert.equal(before.refunds[0].external_id, null);
  assert.deepEqual(before.refunds[0].debits, []);
  assert.equal(before.refunds[0].external, "375");
  assert.equal(before.resolutions.length, 0);
  const p = await open(browser, MAKER, "/commerce/customers");
  const clean = watch(p, [409]);
  await p.locator("[data-shop-tab=orders]").click();
  const show = async (page, id, action) => {
    await page.locator('[data-order="' + id + '"]').click();
    await page.locator('[data-resolution="' + action + '"]').click();
    const form = page.locator(".commerce-body form");
    await fill(form, "reason", "independent review");
    await fill(form, "evidence", "bank statement");
    return form;
  };
  const form = await show(p, oid, "refund_post");
  const amount = form.locator("input[inputmode=decimal]");
  const ref = form.locator('[name="external_id"]');
  const submit = form.locator("[type=submit]");
  assert.equal(await ref.inputValue(), "");
  await amount.fill("6.50");
  assert.match(
    await form.locator("[data-tolerance]").innerText(),
    /超出容限.*流水号.*查验银行借记/,
  );
  let sent = 0;
  p.on("request", (r) => {
    if (r.url() === hub + path + "/propose" && r.method() === "POST") sent++;
  });
  for (const invalid of ["", "   ", "wrong", "1".repeat(21)]) {
    await ref.fill(invalid);
    assert(await submit.isDisabled());
  }
  await ref.fill("70003");
  for (const invalid of ["", "0", "-1", "4.759"]) {
    await amount.fill(invalid);
    assert(await submit.isDisabled());
  }
  await amount.fill("6.50");
  if (process.env.P3_EVIDENCE) {
    await form.locator("label:has([data-tolerance])").screenshot({
      path: process.env.P3_EVIDENCE + "/wise-unbound.png",
      animations: "disabled",
    });
  }
  await submit.click();
  assert.equal(sent, 0);
  await form.locator("[type=checkbox]").check();
  const post = async (transfer, dollars) => {
    await ref.fill("  " + transfer + "  ");
    await amount.fill(dollars);
    assert(await submit.isEnabled());
    const [response] = await Promise.all([
      p.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          r.url() === hub + path + "/propose",
      ),
      submit.click(),
    ]);
    assert.equal(response.request().postDataJSON().external_id, transfer);
    return response;
  };
  for (const [transfer, value, code, message] of [
    [
      "70001",
      "2.74",
      "return_evidence",
      "金额超出容限，请先核实匹配的银行借记凭证",
    ],
    ["70002", "6.50", "return_conflict", "金额与银行借记记录不符，请重新核对"],
  ]) {
    const response = await post(transfer, value);
    assert.equal(response.status(), 409);
    assert.equal((await response.json()).code, code);
    await form.getByText(message, { exact: true }).waitFor();
    const unchanged = await detail();
    assert.equal(unchanged.revision, before.revision);
    assert.equal(unchanged.resolutions.length, 0);
    assert.equal(unchanged.refunds[0].external_id, null);
    assert.equal(fixture("snapshot"), initial);
  }
  const success = await post("70003", "6.50");
  assert.equal(success.status(), 200);
  assert.equal(success.request().postDataJSON().observed, "650");
  await form.waitFor({ state: "detached" });
  assert.equal(sent, 3);
  const pending = await detail();
  assert.equal(pending.resolutions.length, 1);
  assert.equal(pending.resolutions[0].state, "proposed");
  assert.equal(pending.resolutions[0].external_id, "70003");
  assert.equal(fixture("snapshot"), initial);
  await p.locator('[data-order="' + oid + '"]').click();
  await p.locator(".commerce-body h3").waitFor();
  assert.equal(await p.locator("[data-resolution=approve]").count(), 0);
  clean();

  const q = await open(
    browser,
    CHECKER,
    "/commerce/customers",
    1440,
    "light",
    "en",
  );
  const verify = watch(q);
  await q.locator("[data-shop-tab=orders]").click();
  const approval = await show(q, oid, "approve");
  await approval.locator("[type=checkbox]").check();
  await approval.locator("[type=submit]").click();
  await approval.waitFor({ state: "detached" });
  const result = await detail();
  assert.equal(result.status, "refunded");
  assert.equal(result.refunds[0].observed, "650");
  assert.equal(result.refunds[0].difference, "275");
  assert.equal(result.resolutions[0].state, "approved");
  assert.equal(fixture("snapshot"), "0|375|6|1|275");
  console.log(
    "PASS manual Wise unbound lookup, two real 409s without posting, matched debit, independent approval and balanced journal",
  );
  const control = await call("/commerce/orders/" + bound, undefined, CHECKER);
  assert.equal(control.refunds[0].external_id, "70004");
  assert.deepEqual(
    control.refunds[0].debits.map((d) => d.minor),
    ["650"],
  );
  const locked = await show(q, bound, "refund_post");
  assert(!(await locked.locator('[name="external_id"]').isEditable()));
  await locked.locator("[type=checkbox]").check();
  let attempted = 0;
  q.on("request", (r) => {
    if (r.method() === "POST") attempted++;
  });
  for (const [n, blocked] of [
    ["3.75", true],
    ["6.50", false],
    ["6.51", true],
  ]) {
    await locked.locator("input[inputmode=decimal]").fill(n);
    assert.equal(await locked.locator("[type=submit]").isDisabled(), blocked);
  }
  await locked.locator("input[inputmode=decimal]").press("Enter");
  assert.equal(attempted, 0);
  assert.equal(fixture("snapshot"), "0|375|6|1|275");
  verify();
  console.log(
    "PASS bound mismatched debit remains blocked, exact debit enabled",
  );
} finally {
  await browser.close();
}
