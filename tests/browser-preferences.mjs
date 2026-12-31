// Test preference migration and blocked browser settings against a local console.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  CONSOLE_ORIGIN: base,
  TEST_VIEWER: reader,
  TEST_HOST: host,
} = process.env;
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(reader && /^[\w.-]+$/.test(host));
const b = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const [mode, old, value, medium, desktop] of [
    ["legacy", "open", null, false, true],
    ["broken", "compact", "{", false, false],
    ["string", null, '"compact"', false, true],
    ["array", null, '["open"]', false, true],
    [
      "partial",
      "compact",
      '{"medium":"open","desktop":"invalid","extra":"trash"}',
      true,
      false,
    ],
    ["tiers", "open", '{"medium":1,"desktop":"compact"}', false, false],
    ...["access", "read", "write", "quota", "ignored"].map((k) => [
      k,
      null,
      null,
      false,
      true,
    ]),
  ]) {
    const p = await b.newPage({ viewport: { width: 984, height: 960 } });
    p.setDefaultTimeout(6000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.name));
    await p.addInitScript(
      ({ mode, old, value }) => {
        const settings = localStorage;
        if (!sessionStorage.getItem("seeded")) {
          if (old) settings.setItem("hub.rail", old);
          if (value) settings.setItem("server-hub:rail-pref", value);
          settings.setItem("server-hub:detail-chart-sync", "invalid");
          sessionStorage.setItem("seeded", "yes");
        }
        if (mode === "access")
          Object.defineProperty(window, "localStorage", {
            get() {
              throw new DOMException("Blocked", "SecurityError");
            },
          });
        const { getItem, setItem } = Storage.prototype;
        Storage.prototype.getItem = function (k) {
          if (this === settings && mode === "read")
            throw new DOMException("Blocked", "SecurityError");
          return getItem.call(this, k);
        };
        Storage.prototype.setItem = function (k, v) {
          if (this === settings) {
            if (mode === "write" || mode === "quota")
              throw new DOMException(
                "Blocked",
                mode === "quota" ? "QuotaExceededError" : "SecurityError",
              );
            if (mode === "ignored") return;
          }
          setItem.call(this, k, v);
        };
      },
      { mode, old, value },
    );
    await p.goto(base + "/monitor/" + host);
    await p.locator("input[name=key]").fill(reader);
    await p.locator(".gate .btn-primary").click();
    const rail = p.locator(".rail-toggle"),
      sync = p.getByRole("switch");
    const check = async (expanded) =>
      assert.equal(await rail.getAttribute("aria-expanded"), String(expanded));
    const resize = async (width) => {
      await p.setViewportSize({ width, height: 960 });
      await p.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
    };
    await sync.waitFor();
    assert.equal(await sync.getAttribute("aria-checked"), "false");
    await check(medium);
    await rail.click();
    await check(!medium);
    await resize(1440);
    await check(desktop);
    await rail.click();
    await check(!desktop);
    await sync.press("Space");
    await p.reload();
    assert.equal(await sync.getAttribute("aria-checked"), "true");
    await check(!desktop);
    await resize(984);
    await check(!medium);
    if (old || value)
      assert.deepEqual(
        await p.evaluate(() =>
          JSON.parse(localStorage.getItem("server-hub:rail-pref")),
        ),
        {
          desktop: desktop ? "compact" : "open",
          medium: medium ? "compact" : "open",
        },
      );
    assert.deepEqual(errors, []);
    await p.close();
    console.log("PASS", mode);
  }
  for (const mode of ["denied", "ignored", "quota"]) {
    const p = await b.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.name));
    await p.addInitScript((mode) => {
      if (mode === "denied") {
        for (const key of ["localStorage", "sessionStorage"])
          Object.defineProperty(window, key, {
            get() {
              throw new DOMException("Blocked", "SecurityError");
            },
          });
      } else {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (this !== sessionStorage) return original.call(this, key, value);
          if (mode === "quota")
            throw new DOMException("Full", "QuotaExceededError");
        };
      }
    }, mode);
    await p.goto(base + "/monitor");
    await p.locator("[name=key]").fill(reader);
    const revoked = p.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/logout" &&
        r.request().method() === "POST",
    );
    await p.locator(".gate .btn-primary").click();
    await p.locator(".gate [role=alert]").waitFor();
    assert((await revoked).ok());
    assert.equal(await p.locator(".app-shell").count(), 0);
    assert.deepEqual(errors, []);
    console.log("PASS login storage", mode);
    await p.close();
  }
} finally {
  await b.close();
}
