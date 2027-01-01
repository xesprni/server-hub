import assert from "node:assert/strict";
import { portal, register, admin, json } from "./portal-browser.mjs";
import { hub } from "./console-browser.mjs";
export async function buyer(b, lang = "zh-CN", both = true, quantity = 1) {
  const p = await b.newPage({ locale: lang });
  p.setDefaultTimeout(12000);
  const who = await register(p, lang);
  const uid = (await (await p.request.get(portal + "/api/me")).json()).id;
  const headers = {
    Authorization: "Bearer " + admin,
    "Idempotency-Key": crypto.randomUUID(),
    "Content-Type": "application/json",
  };
  const r = await fetch(hub + "/commerce/customers/" + uid + "/adjust", {
    method: "POST",
    headers,
    body: JSON.stringify({
      expected: 0,
      minor: "8000",
      direction: "credit",
      reason: "test",
    }),
  });
  assert.equal(r.status, 200);
  const orders = [];
  for (const smart of both ? [true, false] : [true]) {
    const item = (await json("/products?lang=" + lang)).find(
      (x) => x.routing === smart,
    );
    assert.equal(item.resolved_locale, lang);
    const price = item.prices[0];
    const total = String(BigInt(price.minor) * BigInt(quantity));
    const result = await p.evaluate(
      async (body) => {
        await fetch("/api/auth/context");
        const csrf = document.cookie
          .split("; ")
          .find((k) => k.includes("-xsrf="))
          .split("=")[1];
        const reply = await fetch("/api/orders", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": crypto.randomUUID(),
            "x-portal-csrf": csrf,
          },
          body: JSON.stringify(body),
        });
        return (await reply.json()).id;
      },
      {
        kind: "purchase",
        sku_id: price.id,
        revision: item.revision,
        quantity,
        expected_total: total,
        wallet: total,
        channel: "balance",
      },
    );
    assert(result);
    orders.push(result);
  }
  let services = [];
  for (let n = 0; n < 80; n++) {
    services = await (await p.request.get(portal + "/api/services")).json();
    if (services.length === orders.length * quantity) break;
    await p.waitForTimeout(150);
  }
  assert.equal(services.length, orders.length * quantity);
  const ids = orders.map((id) => services.find((s) => s.order_id === id).id);
  return { who, p, uid, orders, ids };
}
export async function shot(p, selector, name) {
  if (process.env.P3_EVIDENCE) {
    const el = p.locator(selector).first();
    assert.equal(
      await el.locator("svg.access-code,.protected-address bdi").count(),
      0,
    );
    await el.screenshot({
      path: process.env.P3_EVIDENCE + "/" + name + ".png",
      animations: "disabled",
    });
  }
}
