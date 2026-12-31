import assert from "node:assert/strict";
import { launch, open, site, admin, watch } from "./portal-browser.mjs";

const browser = await launch();
let checks = 0;
try {
  for (const locale of ["zh", "en"]) {
    for (const theme of ["light", "dark"]) {
      const p = await open(
        browser,
        admin,
        "/commerce/plans",
        1440,
        theme,
        locale,
      );
      const clean = watch(p);
      for (const width of [390, 984, 1440]) {
        await p.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        for (const path of ["/commerce/plans", "/commerce/customers"]) {
          const r = await p.goto(site + path);
          assert.equal(r.status(), 200);
          const row = p.locator("button.commerce-row").first();
          await row.waitFor();
          assert.equal(await p.locator(".nav-section").count(), 5);
          assert.equal(
            await p.evaluate(
              () => document.documentElement.scrollWidth - innerWidth,
            ),
            0,
          );
          if (width > 767)
            assert.equal(
              await p
                .locator(".rail-scroll")
                .evaluate((n) => n.scrollHeight - n.clientHeight),
              0,
            );
          await row.click();
          await p.locator(".commerce-body h3").first().waitFor();
          const drawer = p.locator(".commerce-body");
          assert.equal(
            await drawer.evaluate((n) => n.scrollWidth - n.clientWidth),
            0,
          );
          await p.keyboard.press("Escape");
          await drawer.waitFor({ state: "detached" });
          checks++;
        }
        clean();
      }
      await p.close();
    }
  }
  assert.equal(checks, 24);
  console.log(
    "PASS",
    checks,
    "commerce list, deep-link, drawer and rail layouts",
  );
} finally {
  await browser.close();
}
