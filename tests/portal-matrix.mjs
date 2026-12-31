import assert from "node:assert/strict";
import { launch, portal, watch, json, register } from "./portal-browser.mjs";
const b = await launch();
let checks = 0;
async function inspect(p, route, selector) {
  await p.goto(portal + route);
  await p.locator(selector).first().waitFor();
  await p.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
  const issues = await p.evaluate(() => {
    const frame = document.documentElement.scrollWidth - innerWidth;
    const outside = [
      ...document.querySelectorAll(
        ".bar>*:not(.wordmark),.bar nav a,.tools>*,main .primary,main .secondary,main input,main select,.metrics>*,footer>*,.picker button,.term",
      ),
    ]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width && (r.left < -0.5 || r.right > innerWidth + 0.5);
      })
      .map((el) => el.tagName);
    return { frame, outside };
  });
  assert.deepEqual(
    issues,
    { frame: 0, outside: [] },
    route + " " + JSON.stringify(issues),
  );
  checks++;
}
try {
  const [offer] = await json("/products");
  for (const lang of ["zh-CN", "zh-TW", "en"]) {
    const ctx = await b.newContext({ locale: lang, reducedMotion: "reduce" });
    const login = await ctx.newPage();
    await register(login, lang);
    await login.close();
    for (const width of [390, 984, 1440])
      for (const theme of ["light", "dark"]) {
        const p = await ctx.newPage();
        const done = watch(p);
        await p.setViewportSize({ width, height: width === 390 ? 844 : 980 });
        await p.addInitScript(
          (v) => localStorage.setItem("portal-theme", v),
          theme,
        );
        for (const [route, sel] of [
          ["/", ".stage"],
          ["/products", ".plan"],
          ["/products/" + offer.slug, ".term"],
          ["/auth/register", ".auth .form"],
          ["/account", ".preferences"],
          ["/account/security", ".device"],
          ["/services", ".notice"],
          ["/finance", ".notice"],
          ["/account/messages", ".notice"],
        ]) {
          await inspect(p, route, sel);
          assert.equal(await p.locator("html").getAttribute("lang"), lang);
          assert.equal(
            await p.locator("html").getAttribute("data-theme"),
            theme,
          );
        }
        await p.locator(".lang-switch").click();
        await p.locator("dialog .languages").waitFor();
        await p.keyboard.press("Escape");
        done();
        console.log(
          "PASS",
          width,
          lang,
          theme,
          9,
          "routes, no overflow or browser errors",
        );
        await p.close();
      }
    await ctx.close();
  }
  assert.equal(checks, 162);
  console.log("PASS", checks, "route/layout checks");
} finally {
  await b.close();
}
