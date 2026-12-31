// Real mouse coordinates only. Capture the target before leaving the chart.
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
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(base));
assert(/^[a-zA-Z0-9._-]+$/.test(host) && reader);
const b = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const lang of ["zh", "en"])
    for (const width of [984, 390, 1440]) {
      const height = width === 390 ? 844 : 1027;
      const p = await b.newPage({
        viewport: { width, height },
        hasTouch: true,
        locale: lang === "en" ? "en-US" : "zh-CN",
      });
      p.setDefaultTimeout(6000);
      await p.addInitScript(
        (l) => localStorage.setItem("hub.language", l),
        lang,
      );
      await p.goto(base + "/monitor/" + host);
      await p.locator("input[name=key]").fill(reader);
      await p
        .locator(".gate button[type=submit], .gate .btn-primary")
        .last()
        .click();
      await p.locator(".carriers-grid .chart-stage svg").first().waitFor();
      await p
        .locator(".range-controls-right button[aria-pressed]")
        .first()
        .click();
      await p.waitForTimeout(450);
      const rects = async () =>
        p.evaluate(() => {
          const overlay = document.querySelector(".chart-card .chart-stage");
          const btn = document.querySelector(
            ".carriers-grid section:nth-child(2) .chart-pane button",
          );
          const region = document.querySelector(
            ".carriers-grid section:nth-child(2) .chart-stage",
          );
          const coord = (n) => {
            const rect = n.getBoundingClientRect();
            return {
              x: rect.left + rect.width / 2,
              y: rect.top + rect.height / 2,
              top: rect.top,
              left: rect.left,
              h: rect.height,
              w: rect.width,
            };
          };
          return [
            overlay,
            btn,
            region,
            document.querySelector(".sync-readout-bar"),
          ].map(coord);
        });
      const [, button] = await rects();
      if (button.y > height - 30)
        await p.evaluate((y) => scrollBy(0, y), button.y - height + 22);
      await p.mouse.move(5, 5);
      await p.waitForTimeout(100);
      const start = await rects();
      const [r] = start;
      r.y = Math.max(r.y, start[3].top + start[3].h + 14);
      assert.ok(r.y < r.top + r.h);

      const hover = async () => {
        await p.mouse.move(r.x, r.y);
        await p.waitForTimeout(60);
        return rects();
      };
      const active = await hover();
      assert.ok((await p.locator(".chart-crosshair-line").count()) >= 8);
      const [, aim] = active;
      await p.mouse.move(aim.x, aim.y, { steps: 1 });
      await p.mouse.down();
      await p.mouse.up();
      await p.waitForTimeout(320);
      const opened = await p.evaluate(() => ({
        title: document.querySelector(".inspector h2")?.innerText,
        stats: document.querySelector(".inspector-stats")?.innerText,
      }));
      const once = !!opened.title?.includes(lang === "en" ? "Unicom" : "联通");
      const delta = (a, b) => a.map((v, i) => +(b[i].top - v.top).toFixed(2));
      const name = lang + "-" + width;
      console.log(
        name,
        "before",
        start.map((v) => v.top.toFixed(1)),
        "deltaY",
        delta(start, active),
        "oneClick",
        once,
      );

      assert.deepEqual(delta(start, active), [0, 0, 0, 0]);
      assert.ok(once);
      assert.ok(opened.stats.includes("ms"));
      const inspector = p.locator(".inspector");
      const outages = await inspector.locator("[data-band=outage]").count();
      assert.equal(
        await inspector.locator(".legend-swatch-outage").count(),
        Number(outages > 0),
      );
      if (outages || (await inspector.locator("[data-band=gap]").count()))
        assert.equal(await inspector.locator(".legend-swatch-gap").count(), 1);
      assert.equal(await inspector.locator(".legend-swatch-zero").count(), 0);
      const configured = await p
        .locator(".carrier-card")
        .nth(1)
        .locator(".carrier-head-left .header-note")
        .allTextContents();
      assert.equal(
        await inspector.locator(".legend-swatch-threshold").count(),
        configured.length,
      );
      if (configured.length)
        assert.ok(
          (await inspector.locator(".chart-legend").innerText()).includes(
            configured[0].split(" ").slice(-2).join(" "),
          ),
        );
      assert.equal(active[3].h, width === 390 ? 64 : 40);
      await p.keyboard.press("ArrowLeft");
      assert.equal(await p.locator(".inspector .cross-tip").count(), 1);
      await p.keyboard.press("Escape");
      await p.waitForTimeout(450);
      assert.equal(await p.locator(".inspector").count(), 0);
      assert.ok(
        await p.evaluate(
          () =>
            document.activeElement ===
            document.querySelector(
              ".carriers-grid section:nth-child(2) .chart-pane button",
            ),
        ),
      );
      await p.mouse.move(2, 2);
      const out = await rects();
      assert.deepEqual(delta(start, out), [0, 0, 0, 0]);
      const canvas = p.locator(".chart-card .chart-stage").first();
      await canvas.evaluate((el) => el.focus({ preventScroll: true }));
      await p.keyboard.press("Home");
      await p.keyboard.press("ArrowRight");
      await p.keyboard.press("End");
      assert.ok((await p.locator(".chart-crosshair-line").count()) >= 8);
      assert.deepEqual(delta(start, await rects()), [0, 0, 0, 0]);
      await p.keyboard.press("Escape");
      assert.equal(await p.locator(".chart-crosshair-line").count(), 0);
      await p.mouse.move(r.x - r.w * 0.19, r.y);
      await p.mouse.down();
      await p.mouse.move(r.x + r.w * 0.18, r.y, { steps: 6 });
      assert.equal(await p.locator(".chart-brush-rect").count(), 1);
      const coords = await rects();
      assert.deepEqual(delta(start, coords), [0, 0, 0, 0]);
      await p.mouse.up();
      const reset = p.getByRole("button", {
        name: lang === "en" ? "Reset zoom" : "重置缩放",
      });
      await reset.waitFor();
      await reset.click();
      const [z, , , bar] = await rects();
      z.y = Math.max(z.y, bar.top + bar.h + 14);
      const client = await p.context().newCDPSession(p);
      for (const [type, offset] of [
        ["touchStart", -0.18],
        ["touchMove", -0.05],
        ["touchMove", 0.15],
        ["touchEnd", 0],
      ]) {
        await client.send("Input.dispatchTouchEvent", {
          type,
          touchPoints:
            type === "touchEnd" ? [] : [{ x: z.x + z.w * offset, y: z.y }],
        });
      }
      await reset.waitFor();
      console.log(name, "PASS stable pointer keyboard brush focus touch");
      await p.close();
    }
} finally {
  await b.close();
}
