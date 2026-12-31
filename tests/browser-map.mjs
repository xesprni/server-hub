// An isolated, populated, loopback console. The browser never receives an admin key.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { views } from "../console/src/monitor/map/projection.ts";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const { TEST_VIEWER: key, CONSOLE_ORIGIN: site, TEST_HUB: hub } = process.env;
for (const url of [site, hub]) assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(key?.length >= 32);

const b = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const width of [390, 984, 1440, 1920])
    for (const lang of ["zh", "en"]) {
      const mobile = width === 390,
        en = lang === "en",
        mode = en ? "dark" : "light";
      const p = await b.newPage({
        viewport: { width, height: mobile ? 844 : 1027 },
        locale: en ? "en-US" : "zh-CN",
        hasTouch: true,
        isMobile: mobile,
      });
      p.setDefaultTimeout(7500);
      const errors = [],
        external = [],
        assets = [],
        requests = [];
      p.on("pageerror", (e) => errors.push(e.name));
      p.on("console", (m) => {
        if (m.type() === "error") errors.push(m.type());
      });
      p.on("request", (r) => {
        const url = new URL(r.url());
        if (url.hostname !== "127.0.0.1") external.push(url.protocol);
        if (url.pathname.startsWith("/assets/world-"))
          assets.push(url.pathname);
        if (url.origin === hub) requests.push(url.pathname);
      });
      p.on("websocket", (s) => {
        if (new URL(s.url()).hostname !== "127.0.0.1") external.push("ws");
      });
      await p.addInitScript(
        ([l, m]) => {
          localStorage.setItem("hub.language", l);
          localStorage.setItem("hub.mode", m);
          window.blocked = [];
          document.addEventListener("securitypolicyviolation", (e) =>
            window.blocked.push(e.violatedDirective),
          );
        },
        [lang, mode],
      );
      const response = await p.goto(site + "/monitor?mode=map");
      assert.match(
        response.headers()["content-security-policy"],
        /default-src 'self'/,
      );
      await p.locator("input[name=key]").fill(key);
      await p.locator(".gate .btn-primary").click();
      const root = p.locator(".map-shell"),
        view = p.locator(".map-svg"),
        controls = p.locator(".map-controls button");
      const labels = p.locator(".map-hit"),
        list = p.locator(".city-hosts a");
      await labels.first().waitFor();
      await root.evaluate((n) =>
        scrollBy(0, n.getBoundingClientRect().top - 66),
      );
      await p.waitForTimeout(380);
      const full = await list.count();
      assert(full > 2);
      const read = async () =>
        view.evaluate((el) => {
          const rect = (n) => n.getBoundingClientRect();
          const r = rect(el),
            card = el.closest(".map-canvas-card");
          const header = rect(card.querySelector(".map-card-head")),
            legend = rect(card.querySelector(".chart-legend"));
          const bounds = [
            r.top - header.bottom,
            r.left - header.left,
            r.right - header.right,
            r.bottom - legend.top,
          ];
          const anchors = [...el.querySelectorAll(".map-anchor")].map(rect);
          const pills = [...el.querySelectorAll(".map-pill")].map(rect);
          const boxes = [...el.querySelectorAll(".map-hit")].map(rect);
          const overlap = (a, b) =>
            a.left < b.right &&
            b.left < a.right &&
            a.top < b.bottom &&
            b.top < a.bottom;
          const inside = (box) =>
            box.left >= r.x - 0.1 &&
            box.right <= r.right + 0.1 &&
            box.top >= r.y - 0.1 &&
            box.bottom <= r.bottom + 0.1;
          const clear = (items) =>
            items.every((a, i) =>
              items.slice(i + 1).every((b) => !overlap(a, b)),
            );
          const border = getComputedStyle(el.querySelector(".map-boundaries"));
          const T = el.getScreenCTM();
          return {
            bounds,
            scaleDifference: Math.abs(T.a - T.d),
            noOverlap:
              clear(pills) &&
              clear(boxes) &&
              pills.every((a) => anchors.every((b) => !overlap(a, b))),
            inside: [...boxes, ...pills].every(inside),
            overflow: document.documentElement.scrollWidth - innerWidth,
            border: [
              border.strokeWidth,
              border.strokeDasharray,
              border.vectorEffect,
              border.pointerEvents,
            ],
            view: el.getAttribute("viewBox"),
            top: r.top,
            anchors: anchors.map((a) => [a.x, a.y]),
          };
        });
      const check = async (k) => {
        const state = await read();
        assert(state.bounds.every((n) => Math.abs(n) < 0.05));
        assert(
          state.scaleDifference < 0.001 && state.inside && state.noOverlap,
        );
        assert.equal(state.overflow, 0);
        assert.deepEqual(state.border, [
          "0.6px",
          "1.8px, 2.2px",
          "non-scaling-stroke",
          "none",
        ]);
        assert.equal(state.view, views[k].join(" "));
        return state;
      };
      const initial = await check("global");
      const target = labels.first();
      const title = await target.getAttribute("aria-label");
      await target.hover();
      await p.locator(".map-hover-chip.visible").waitFor();
      const active = await read();
      assert.deepEqual(active.anchors, initial.anchors);
      assert.equal(initial.top, active.top);
      await target.focus();
      await p.keyboard.press("Enter");
      assert.equal(await target.getAttribute("aria-pressed"), "true");
      assert((await list.count()) < full);
      await p.keyboard.press("Space");
      assert.equal(await list.count(), full);
      await target.tap();
      assert.equal(await target.getAttribute("aria-pressed"), "true");
      await target.tap();
      assert.equal(await list.count(), full);
      assert.equal(
        await target.getAttribute("aria-label").then((x) => x.split(" · ")[0]),
        title.split(" · ")[0],
      );
      const click = (loc) => (mobile ? loc.tap() : loc.click());
      for (const [i, k] of Object.keys(views).entries()) {
        await click(controls.nth(i));
        await p.waitForTimeout(350);
        await check(k);
      }
      await p.emulateMedia({ reducedMotion: "reduce" });
      const quiet = await controls.first().evaluate(
        (el) =>
          new Promise((done) => {
            el.click();
            requestAnimationFrame(() =>
              done([
                document.querySelector(".map-svg").getAttribute("viewBox"),
                getComputedStyle(document.querySelector(".map-leader"))
                  .transitionDuration,
              ]),
            );
          }),
      );
      assert.deepEqual(quiet, ["0 0 1000 460", "0s"]);
      await p.locator(".filter-bar .segmented-btn").nth(1).click();
      await p.locator(".machine").first().waitFor();
      await p.locator(".filter-bar .segmented-btn").nth(3).click();
      await view.waitFor();
      assert.equal(assets.filter((s) => s.endsWith(".js")).length, 1);
      assert.equal(requests.filter((s) => s === "/monitor-overview").length, 1);
      assert.deepEqual(await p.evaluate(() => window.blocked), []);
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
      console.log(
        "PASS",
        width,
        mode,
        "4 viewports, card seams, labels, hover, touch, keys, reduced motion, single import, CSP",
      );
      await p.close();
    }
} finally {
  await b.close();
}
