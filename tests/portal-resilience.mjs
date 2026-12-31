// Deliberately simulate a missing route asset, namespace, entry data and blocked browser storage.
import { launch, portal, button, watch, register } from "./portal-browser.mjs";
import assert from "node:assert/strict";
const b = await launch();
const signal = async (p) =>
  p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
async function page() {
  const p = await b.newPage({ locale: "en" });
  p.setDefaultTimeout(9000);
  await p.addInitScript(() => {
    window.failures = [];
    window.addEventListener("portal-failure", (e) =>
      window.failures.push(e.detail),
    );
    window.marker = crypto.randomUUID();
  });
  return p;
}
try {
  for (const [pattern, category] of [
    [/\/Catalog-[\w-]+\.js/, "route"],
    [/\/Catalog-[\w-]+\.css/, "route"],
    [/\/catalog-[\w-]+\.js/, "locale"],
    [/\/common-[\w-]+\.js/, "locale"],
  ]) {
    const p = await page();
    let online = false,
      attempts = 0;
    await p.route(pattern, (r) => {
      if (online) {
        if (r.request().url().includes("retry=")) attempts++;
        return r.continue();
      }
      return r.abort("internetdisconnected");
    });
    await p.goto(portal + "/products?lang=en");
    await button(p, "Reload").waitFor();
    const id = await p.evaluate(() => window.marker);
    assert.deepEqual(await p.evaluate(() => window.failures), [{ category }]);
    online = true;
    await button(
      p,
      pattern.source.includes("common-") ? "Retry" : "Try again",
    ).click();
    await p.locator(".plan").first().waitFor();
    assert.equal(id, await p.evaluate(() => window.marker));
    assert(attempts > 0, pattern.source);
    assert.equal(
      await p
        .locator(".offers")
        .first()
        .evaluate((el) => getComputedStyle(el).display),
      "grid",
    );
    await p.close();
  }
  console.log(
    "PASS route JS, CSS, common and catalog namespaces recover in the same document",
  );
  {
    const p = await page();
    await p.route("**/api/products?*", (r) => r.fulfill({ json: {} }), {
      times: 1,
    });
    await p.goto(portal + "/");
    await p.getByText("Unable to display this page. Try again.").waitFor();
    assert.deepEqual(await p.evaluate(() => window.failures), [
      { category: "render" },
    ]);
    await button(p, "Try again").click();
    await p.locator(".stage").waitFor();
    await p.close();
  }
  console.log(
    "PASS render error distinct from loading error, observed category only",
  );
  for (const resource of ["site-config*", "auth/context"]) {
    const p = await page();
    await p.route("**/api/" + resource, (r) => r.abort("failed"), { times: 1 });
    await p.goto(portal + "/");
    await p.getByRole("alert").waitFor();
    const id = await p.evaluate(() => window.marker);
    await signal(p);
    await p.locator(".stage").waitFor();
    assert.equal(await p.evaluate(() => window.marker), id);
    await p.close();
  }
  console.log(
    "PASS returning to the tab heals either bootstrap failure without reload",
  );
  {
    const p = await page(),
      clean = watch(p);
    await p.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("Disabled", "SecurityError");
        },
      });
    });
    await p.goto(portal + "/auth?lang=en-GB");
    const before = await p.locator("html").getAttribute("data-theme");
    await button(p, "Switch appearance").click();
    await p.waitForFunction(
      (value) => document.documentElement.dataset.theme !== value,
      before,
    );
    await p.locator('a[href="/auth/verify"]').click();
    await p.locator("input[name=code]").waitFor();
    await p.goto(portal + "/?lang=zh-Hant-HK");
    await p.locator(".hero h1").waitFor();
    assert.equal(await p.locator("html").getAttribute("lang"), "zh-TW");
    clean();
    await p.close();
  }
  console.log(
    "PASS privacy storage disabled, theme changes, explicit verification link and BCP-47 fallback",
  );
  {
    const p = await page();
    await register(p, "en");
    const profile = await p.locator("input[name=nickname]").inputValue();
    await p.route("**/api/auth/context", async (r) => {
      const response = await r.fetch(),
        payload = await response.json();
      payload.profile.nickname = "Updated";
      payload.profile.revision++;
      payload.profile.timezone = "Unknown/Zone";
      await r.fulfill({ response, json: payload });
    });
    await signal(p);
    await p.waitForFunction(
      (value) =>
        document.querySelector("input[name=nickname]")?.value !== value,
      profile,
    );
    await p.route(
      "**/api/me/security",
      (r) => r.fulfill({ json: { code: "failed" }, status: 503 }),
      { times: 1 },
    );
    await p.locator('a[href="/account/security"]').click();
    await p.locator(".device").first().waitFor();
    const error = await p.getByRole("alert").innerText();
    assert(
      error.includes("Unable to load") && !error.includes("Failed sign-in"),
    );
    await p.close();
  }
  console.log(
    "PASS profile revision refresh, timezone fallback, security event and load-failure keys separated",
  );
} finally {
  await b.close();
}
