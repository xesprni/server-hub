import assert from "node:assert/strict";
import { launch, portal, button } from "./portal-browser.mjs";
const browser = await launch();
try {
  const p = await browser.newPage({
    locale: "en",
    viewport: { width: 390, height: 844 },
  });
  p.setDefaultTimeout(9000);
  let dropped = 0,
    offline = true;
  await p.route(/\/assets\/Catalog-[\w-]+\.js$/, (r) => {
    if (!offline) return r.continue();
    dropped++;
    return r.abort("internetdisconnected");
  });
  await p.goto(portal + "/products?lang=en");
  await button(p, "Reload").waitFor();
  assert(dropped >= 1);
  offline = false;
  await button(p, "Reload").click();
  await p.locator(".plan").first().waitFor();
  await p.evaluate(() => {
    document.documentElement.dir = "rtl";
  });
  const overflow = () =>
    p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.equal(await overflow(), 0);
  await button(p, "Menu").press("Enter");
  await p.getByRole("dialog").waitFor();
  assert.equal(await overflow(), 0);
  await p.keyboard.press("Escape");
  await button(p, "Language").press("Enter");
  await p.getByRole("searchbox").fill("zh-TW");
  assert.equal(await p.locator(".languages section button").count(), 1);
  await p.locator(".languages section button").press("Enter");
  await p.locator("html[lang=zh-TW][dir=ltr]").waitFor({ state: "attached" });
  assert.equal(await overflow(), 0);
  console.log(
    "PASS interrupted catalog chunk recovers on retry, RTL bounds, menu keyboard control and searchable locale",
  );
} finally {
  await browser.close();
}
