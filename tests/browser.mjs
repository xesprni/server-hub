// Install Playwright in an isolated review directory and pass its path as PLAYWRIGHT.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const root = process.env.CONSOLE_ORIGIN;
assert(root.startsWith("http://127.0.0.1:"));
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const p = await browser.newPage({ viewport: { width: 1280, height: 780 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(root);
  await p.locator("input").fill(process.env.BOOTSTRAP_KEY);
  await p.getByRole("button", { name: "登录", exact: true }).click();
  await p
    .getByRole("heading", { name: "监控总览", exact: true })
    .waitFor({ timeout: 8000 });
  for (const route of ["/releases", "/subscriptions"]) {
    await p.goto(root + route);
    await p.locator("td a").first().click({ timeout: 5000 });
    await p.locator("article").waitFor({ timeout: 5000 });
    const url = p.url();
    await p.reload();
    await p.locator("article").waitFor({ timeout: 5000 });
    console.log("PASS detail reload", url);
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(root + "/hosts");
  await p.locator("td").first().waitFor({ timeout: 5000 });
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= 390));
  for (const path of ["/v1/hosts", "/v2/subscriptions", "/api/v1/me"])
    assert.equal((await fetch(root + path)).status, 404);
  console.log("PASS mobile, login, rejected prefixes");
  assert.equal(errors.length, 0);
} finally {
  await browser.close();
}
