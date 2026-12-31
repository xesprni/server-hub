import assert from "node:assert/strict";
import {
  launch,
  portal,
  watch,
  register,
  json,
  button,
  site,
  open,
  admin,
} from "./portal-browser.mjs";
const b = await launch();
let count = 0;
async function inspect(p, selector) {
  await p.locator(selector).first().waitFor();
  await p.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r)),
    );
  });
  const issues = await p.evaluate(() => {
    const outside = [
      ...document.querySelectorAll(
        "main button, main select, main input, .shop a, .shop .usd, .shop .shop-row, .commerce-row,.commerce-body, dialog[open]",
      ),
    ]
      .filter((n) => {
        const r = n.getBoundingClientRect();
        return (
          r.width &&
          (r.left < -0.5 ||
            r.right > innerWidth + 0.5 ||
            (n.scrollWidth > n.clientWidth + 1 && n.clientWidth > 0))
        );
      })
      .map((n) => n.tagName + "." + n.className);
    return {
      frame: document.documentElement.scrollWidth - innerWidth,
      outside,
    };
  });
  assert.deepEqual(
    issues,
    { frame: 0, outside: [] },
    selector + " " + JSON.stringify(issues),
  );
  count++;
}
try {
  const catalog = await json("/products"),
    item = catalog.find((i) => i.routing);
  for (const lang of ["zh-CN", "zh-TW", "en"]) {
    const ctx = await b.newContext({ locale: lang, reducedMotion: "reduce" }),
      p = await ctx.newPage();
    const check = watch(p);
    await register(p, lang);
    await p.goto(portal + "/products/" + item.slug);
    const cart = p.locator("[data-add]").first();
    await cart.click();
    await p.locator(".cart-line").waitFor();
    await p.keyboard.press("Escape");
    await p.locator("[data-buy]").click();
    await p.locator("[data-channel=stripe]").click();
    await p.locator("[data-place]").click();
    await p.locator("[data-scenario=success]").click();
    await p.locator("[data-state=fulfilled]").waitFor({ timeout: 18000 });
    await p.goto(portal + "/checkout?fund=319");
    await p.locator("[data-channel=crypto]").click();
    await p.locator("[data-place]").click();
    await p.locator("svg.code-box").waitFor();
    const payment = new URL(p.url()).pathname;
    for (const width of [390, 984, 1440])
      for (const theme of ["light", "dark"]) {
        await p.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await p.evaluate((t) => localStorage.setItem("portal-theme", t), theme);
        for (const [route, selector] of [
          ["/products/" + item.slug, "[data-buy]"],
          ["/cart", ".cart-line"],
          ["/checkout", "[data-place]"],
          [payment, ".code-box"],
          ["/services", "[data-renew]"],
          ["/finance", ".order-line"],
          ["/finance?tab=ledger", ".history"],
        ]) {
          await p.goto(portal + route);
          await inspect(p, selector);
          assert.equal(await p.locator("html").getAttribute("lang"), lang);
          assert.equal(
            await p.locator("html").getAttribute("data-theme"),
            theme,
          );
          if (route === "/finance") {
            await p.locator("[data-fund]").click();
            await inspect(p, ".fund");
            await p.keyboard.press("Escape");
            await p.locator(".order-line").last().click();
            await inspect(p, ".sheet .receipt");
            await p.keyboard.press("Escape");
          }
        }
        console.log("PASS shop matrix", lang, width, theme);
        check();
      }
    await ctx.close();
  }
  assert.equal(count, 162);
  for (const locale of ["zh", "en"])
    for (const theme of ["light", "dark"]) {
      const p = await open(b, admin, "/commerce/channels", 1440, theme, locale);
      const check = watch(p);
      for (const width of [390, 984, 1440]) {
        await p.setViewportSize({ width, height: 900 });
        await p.goto(site + "/commerce/channels");
        await inspect(p, "[data-channel=wise]");
        await p.locator("[data-channel=wise]").click();
        await inspect(p, ".commerce-body");
        await p.keyboard.press("Escape");
        await p.goto(site + "/commerce/customers");
        for (const tab of ["orders", "wise"]) {
          await p.locator("[data-shop-tab=" + tab + "]").click();
          await inspect(p, "[data-order]");
          await p.locator("[data-order]").first().click();
          await inspect(p, ".commerce-body");
          await p.keyboard.press("Escape");
        }
        if (width === 1440) {
          const nav = p.locator(".nav-rail nav a");
          assert.equal(await nav.count(), 14);
          assert(
            await nav.evaluateAll((links) =>
              links.every((el) => {
                const r = el.getBoundingClientRect();
                return r.top >= 0 && r.bottom <= innerHeight;
              }),
            ),
          );
          assert(
            await p
              .locator(".rail-scroll")
              .evaluate((n) => n.scrollHeight === n.clientHeight),
          );
        }
        check();
      }
      await p.close();
    }
  assert.equal(count, 234);
  console.log(
    "PASS 162 portal and 72 finance console layouts with zero overflow",
  );
} finally {
  await b.close();
}
