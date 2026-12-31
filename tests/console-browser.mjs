// Disposable loopback services and synthetic identities only.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
export const {
  TEST_HUB: hub,
  CONSOLE_ORIGIN: site,
  BOOTSTRAP_KEY: admin,
  TEST_HOST: host,
} = process.env;
for (const value of [site, hub])
  assert.match(value, /^http:\/\/127\.0\.0\.1:\d+$/);
export const launch = () =>
  chromium.launch({ channel: "chrome", headless: true });
export const button = (p, name) => p.getByRole("button", { name, exact: true });
export async function open(
  browser,
  key,
  path,
  width = 1440,
  mode = "light",
  language = "zh",
) {
  assert(key && key.length >= 32);
  const p = await browser.newPage({
    viewport: { width, height: 900 },
    reducedMotion: "reduce",
  });
  p.setDefaultTimeout(9000);
  await p.addInitScript(
    ([theme, lang]) => {
      localStorage.setItem("hub.mode", theme);
      localStorage.setItem("hub.language", lang);
    },
    [mode, language],
  );
  await p.goto(site + path);
  await p.locator("input[name=key]").fill(key);
  await p.locator(".gate .btn-primary").click();
  await p.locator(".workspace").waitFor();
  return p;
}
export async function call(
  path,
  body,
  key = admin,
  status = 200,
  method = body ? "POST" : "GET",
) {
  const r = await fetch(hub + path, {
    method,
    redirect: "error",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(r.status, status, path.split("?")[0]);
  if (status === 200) return r.json();
}
export function clean(p) {
  return p.evaluate(() => document.documentElement.scrollWidth === innerWidth);
}
