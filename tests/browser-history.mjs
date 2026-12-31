// Local populated monitor. The controlled socket frames below never leave the browser.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  TEST_HUB: hub,
  CONSOLE_ORIGIN: site,
  TEST_VIEWER: key,
  TEST_HOST: id,
} = process.env;
for (const url of [hub, site]) assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(key && /^[a-zA-Z0-9._-]+$/.test(id));
const b = await chromium.launch({ channel: "chrome", headless: true });
try {
  const p = await b.newPage({
    locale: "zh-CN",
    viewport: { width: 984, height: 1027 },
  });
  p.setDefaultTimeout(7000);
  const errors = [],
    snapshots = [];
  p.on("pageerror", (e) => errors.push(e.name));
  p.on("response", (r) => {
    if (
      r.request().method() === "GET" &&
      r.url().startsWith(hub + "/monitor-overview")
    )
      snapshots.push(new URL(r.url()).searchParams.get("host"));
  });
  await p.addInitScript(() => {
    const Raw = WebSocket;
    window.WebSocket = class extends Raw {
      constructor(...args) {
        super(...args);
        window.socket = this;
        // The deterministic clock below supplies all samples for this test.
        this.addEventListener("message", (event) => {
          if (event.isTrusted) event.stopImmediatePropagation();
        });
      }
    };
  });
  await p.goto(site + "/monitor/" + id);
  await p.locator("input[name=key]").fill(key);
  await p.locator(".gate .btn-primary").click();
  await p.locator(".wave").first().waitFor();
  await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await p.waitForTimeout(250);
  assert(snapshots.length >= 2 && snapshots.every((v) => v === id));
  assert((await p.locator(".quick-switch a").count()) > 1);
  console.log("PASS only single-host snapshots and scoped quick switches");
  const year = p.locator(".range-scroll .segmented-btn").last();
  await year.click();
  const chart = p.locator(".resources-grid .chart-stage").first();
  await chart.locator(".bucket-peaks").waitFor();
  await chart.evaluate((n) => n.scrollIntoView({ block: "center" }));
  const rect = await chart.boundingBox();
  const x = rect.x + rect.width * 0.5,
    y = rect.y + rect.height * 0.55;
  const clock = chart.locator(".cross-tip");
  await p.mouse.move(x, y);
  assert.doesNotMatch(await clock.innerText(), /:/);
  await p.mouse.down();
  await p.mouse.move(x + rect.width * 0.08, y, { steps: 4 });
  await p.mouse.up();
  await p.mouse.move(x + 2, y);
  assert.match(await clock.innerText(), /\d\d:\d\d/);
  console.log("PASS zoomed year readout uses the active range");
  const live = p.locator(".range-scroll .segmented-btn").first();
  await live.click();
  await p.waitForFunction(() => window.socket?.readyState === 1);
  const push = async (gpu) =>
    p.evaluate((gpu) => {
      const frame = {
        at: Math.floor(Date.now() / 1000) + (gpu ? 1 : 0),
        samples: [
          {
            source: "host",
            value: 32,
            detail: {
              system: gpu ? { gpu_temperature: 60, vram_bytes: 500 } : {},
            },
          },
          { source: "cu", value: gpu ? 48 : 42, detail: { loss: 0 } },
          ...(gpu ? [{ source: "svc-check", value: 1 }] : []),
        ],
      };
      window.socket.dispatchEvent(
        new MessageEvent("message", { data: JSON.stringify(frame) }),
      );
    }, gpu);
  // Isolate the pointer from the clock. Holding without physical motion
  // must not turn into a brush as the live window slides underneath it.
  const epoch = Math.floor(Date.now() / 1000) - 2000;
  const frame = async (n) =>
    p.evaluate(
      ({ n, epoch }) => {
        const at = epoch + n * 10;
        window.socket.dispatchEvent(
          new MessageEvent("message", {
            data: JSON.stringify({
              at,
              samples: [
                { source: "ct", value: n, detail: { loss: 0 } },
                {
                  source: "host",
                  value: 42,
                  detail: n === 49 ? {} : { rx: 988.5e6, tx: 976.5e6 },
                },
                ...(n % 3 === 1
                  ? [{ source: "bgp", value: 52, detail: { loss: 0 } }]
                  : []),
              ],
            }),
          }),
        );
      },
      { n, epoch },
    );
  for (let n = 0; n <= 90; n++) await frame(n);
  const ct = p.locator(".carriers-grid .chart-stage").first();
  await ct.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const bounds = await ct.boundingBox();
  await p.mouse.move(bounds.x + 38 + (bounds.width - 43) / 2, bounds.y + 4);
  const hair = ct.locator(".chart-crosshair-line");
  const start = await hair.boundingBox();
  const time = () => ct.locator(".cross-tip").getAttribute("data-at");
  const at = Number(await time());
  await p.mouse.down();
  for (let n = 91; n <= 94; n++) await frame(n);
  await p.waitForFunction(
    (at) =>
      Number(document.querySelector(".carriers-grid .cross-tip")?.dataset.at) >=
      at + 40,
    at,
  );
  assert.equal((await hair.boundingBox()).x, start.x);
  await p.mouse.up();
  assert.equal(
    await p.getByRole("button", { name: "重置缩放" }).isDisabled(),
    true,
  );
  assert.equal(await p.locator(".cross-tip").count(), 1);
  console.log(
    "PASS stationary pointer follows live time without drift or accidental zoom",
  );
  await p.setViewportSize({ width: 390, height: 844 });
  const traffic = p.locator(".traffic-quota-grid .chart-stage");
  // Wait for the viewport change and the SVG's ResizeObserver before
  // capturing coordinates. The hover assertions below use that fixed box.
  await p.waitForFunction(() => {
    const stage = document.querySelector(".traffic-quota-grid .chart-stage");
    return (
      stage.clientWidth > 250 &&
      stage.clientWidth < 390 &&
      stage.querySelector("svg").viewBox.baseVal.width === stage.clientWidth
    );
  });
  await traffic.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = await traffic.boundingBox();
  for (const pos of [0.5, 0.6, 0.5]) {
    await p.mouse.move(box.x + 70 + (box.width - 75) * pos, box.y + 2);
    await traffic.locator(".cross-tip").waitFor();
    assert.equal((await traffic.boundingBox()).y, box.y);
  }
  console.log(
    "PASS narrow traffic header remains fixed for missing and long readings",
  );
  await p.setViewportSize({ width: 984, height: 1027 });
  await push(false);
  const line = p.locator(".carrier-card").filter({ hasText: "联通" }).first();
  await line.locator("button").first().click();
  const stats = p.locator(".inspector-stats");
  assert.match(await stats.innerText(), /42 ms/);
  await push(true);
  await p.waitForTimeout(120);
  assert.match(await stats.innerText(), /48 ms/);
  assert.match(await p.locator(".inspector h2").innerText(), /联通/);
  await p.keyboard.press("Escape");
  await p.locator(".inspector").waitFor({ state: "hidden" });
  await p.evaluate(() =>
    window.socket.dispatchEvent(new MessageEvent("message", { data: "{" })),
  );
  await p.locator(".system-banner.warn").waitFor();
  assert.equal(
    await line.locator(".chart-pane-value").first().innerText(),
    "—",
  );
  await p.waitForFunction(() => window.socket.readyState === 1);
  assert.deepEqual(errors, []);
  console.log(
    "PASS live inspector identity through GPU and service insertion, malformed frame recovery",
  );
  await p.goto(site + "/traffic");
  const from = p.locator("[name=from]"),
    until = p.locator("[name=until]");
  await from.fill("2026-05-02T00:00");
  await until.fill("2026-05-01T00:00");
  await p.locator(".traffic-filter button").first().click();
  await p.locator(".traffic-filter [role=alert]").waitFor();
  assert.equal(new URL(p.url()).search, "");
  console.log("PASS reversed date range stayed local");
  await p.locator(".traffic-filter").evaluate((el) => {
    el.addEventListener(
      "formdata",
      (event) => event.formData.set("from", "invalid"),
      { once: true },
    );
    el.requestSubmit();
  });
  await p.waitForTimeout(150);
  assert.equal(new URL(p.url()).search, "");
  console.log("PASS invalid dates never reach the query string");
} finally {
  await b.close();
}
