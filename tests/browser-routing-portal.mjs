// Point only at a disposable customer site with a real loopback Portal API.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { checkCredits } from "./browser-routing-credits.mjs";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const origin = process.env.TEST_PORTAL_SITE;
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const locale of ["zh-CN", "en"])
    for (const width of [390, 1440])
      for (const path of ["/", "/products"]) {
        const page = await browser.newPage({
          locale,
          viewport: { width, height: 900 },
        });
        const errors = [];
        let config = false;
        page.on("pageerror", () => errors.push("script"));
        page.on("console", (m) => {
          if (m.type() === "error") errors.push("console");
        });
        page.on("request", (r) => {
          if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin)
            errors.push("external");
        });
        page.on("response", (r) => {
          if (r.status() >= 400) errors.push(r.status());
          if (r.url().startsWith(origin + "/api/site-config?") && r.ok())
            config = true;
        });
        const home = await page.goto(origin + path);
        assert.equal(home.status(), 200);
        assert.match(
          home.headers()["content-security-policy"],
          /frame-ancestors 'none'/,
        );
        await checkCredits(page);
        assert(config);
        assert.deepEqual(errors, []);
        console.log(
          "PASS customer site",
          locale,
          width,
          path,
          "no third-party requests or errors",
        );
        await page.close();
      }
} finally {
  await browser.close();
}
