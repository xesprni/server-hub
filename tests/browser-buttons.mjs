// Exercise a populated loopback console, including non-focusing range changes.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  CONSOLE_ORIGIN: site,
  TEST_HUB: hub,
  TEST_VIEWER: viewer,
  TEST_HOST: host,
} = process.env;
for (const value of [site, hub])
  assert.match(value, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(viewer && /^[\w.-]+$/.test(host));
const browser = await chromium.launch({ channel: "chrome", headless: true });
const size = (el) =>
  el.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return [rect.width, rect.height];
  });
const frames = (p) =>
  p.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
try {
  for (const lang of ["en", "zh"]) {
    const p = await browser.newPage({
      viewport: { width: 1440, height: 960 },
      reducedMotion: "reduce",
    });
    p.setDefaultTimeout(12000);
    await p.addInitScript(
      (lang) => localStorage.setItem("hub.language", lang),
      lang,
    );
    await p.goto(site + "/monitor/" + host);
    const login = p.locator(".gate .btn-primary");
    assert.equal((await size(login))[1], 34);
    await p.locator("[name=key]").fill(viewer);
    await login.press("Enter");
    const range = p.locator(".range-scroll"),
      items = range.locator(".segmented-btn"),
      wide = p.locator(".wide-chart-toggle");
    await wide.waitFor();
    const original = await size(wide);
    await wide.click();
    assert.deepEqual(await size(wide), original);
    await wide.click();
    const box = async (index) => {
      await frames(p);
      const view = await range.evaluate((el, index) => {
        const active = el.querySelector('[aria-pressed="true"]');
        const first = el.getBoundingClientRect(),
          second = active.getBoundingClientRect();
        return {
          visible: second.left >= first.left && second.right <= first.right,
          correct: active === el.querySelectorAll("button")[index],
          focused: active === document.activeElement,
          offset: el.scrollLeft,
          y: scrollY,
        };
      }, index);
      assert(view.correct && view.visible && !view.focused);
      return view;
    };
    for (const i of [6, 7]) {
      await p.setViewportSize({ width: 1440, height: 960 });
      await items.nth(i).evaluate((el) => el.click());
      const desktop = await box(i);
      await p.setViewportSize({ width: 390, height: 844 });
      assert.equal((await box(i)).y, desktop.y);
      await range.evaluate((el) => (el.scrollLeft = 0));
      // A real refresh on the same range must respect intentional panning.
      const response = p.waitForResponse(
        (r) =>
          r.request().method() === "GET" &&
          new URL(r.url()).pathname === "/monitor-overview",
      );
      await p.locator(".topbar-right button").last().click();
      await (await response).finished();
      await frames(p);
      assert.equal(await range.evaluate((el) => el.scrollLeft), 0);
      await items.first().evaluate((el) => el.click());
      await box(0);
      await items.nth(i).evaluate((el) => el.click());
      await box(i);
      await p.reload();
      await range.waitFor();
      await box(3);
    }
    const keyboard = async (index) => {
      await frames(p);
      const result = await items.nth(index).evaluate((button) => {
        const strip = button.closest(".range-scroll");
        const target = button.getBoundingClientRect();
        const box = strip.getBoundingClientRect();
        const hints = [...strip.parentElement.querySelectorAll(".range-edge")];
        return {
          focused:
            button === document.activeElement &&
            button.matches(":focus-visible"),
          visible: target.left >= box.left && target.right <= box.right,
          clear: hints.every((h) => {
            const rect = h.getBoundingClientRect();
            return (
              getComputedStyle(h).pointerEvents === "none" &&
              (target.left >= rect.right || target.right <= rect.left)
            );
          }),
          ring: getComputedStyle(button).outlineWidth,
          left: !!strip.parentElement.querySelector(".range-edge.start"),
          right: !!strip.parentElement.querySelector(".range-edge.end"),
          overflow: strip.scrollWidth > strip.clientWidth,
        };
      });
      assert(result.focused && result.visible && result.clear);
      assert.equal(result.ring, "2px");
      if (index === 0 || index === 7) {
        assert.equal(result.left, index === 7 && result.overflow);
        assert.equal(result.right, index === 0 && result.overflow);
      }
    };
    await items.first().focus();
    for (let i = 1; i <= 7; i++) {
      await p.keyboard.press("Tab");
      await keyboard(i);
    }
    for (let i = 6; i >= 0; i--) {
      await p.keyboard.press("Shift+Tab");
      await keyboard(i);
    }
    await items.first().blur();
    for (const width of [390, 984, 1366, 1440]) {
      await p.setViewportSize({ width, height: width === 390 ? 844 : 960 });
      await frames(p);
      const phone = width === 390,
        bar = phone ? 36 : 28;
      const head = await p.evaluate(() =>
        [".brand-row", ".topbar"].map((s) => {
          const r = document.querySelector(s).getBoundingClientRect();
          return [r.height, r.bottom];
        }),
      );
      assert.deepEqual(head, [
        [56, 56],
        [56, 56],
      ]);
      assert.deepEqual(await size(p.locator(".rail-toggle")), [bar, bar]);
      assert.deepEqual(
        await size(p.locator(".chart-pane .btn").first()),
        [28, 28],
      );
      assert.equal((await size(items.first()))[1], phone ? 34 : 26);
      if (phone) {
        const metrics = await p.evaluate(() => {
          const face = (el) => {
            const layer = getComputedStyle(el, "::before");
            const rect = el.getBoundingClientRect();
            for (const y of [rect.top + 1, rect.bottom - 1]) {
              if (
                !el.contains(
                  document.elementFromPoint(rect.left + rect.width / 2, y),
                )
              )
                throw Error("Inset face clipped a touch edge");
            }
            return [rect.height, parseFloat(layer.height), layer.pointerEvents];
          };
          const crumb = document.querySelector(".crumb-current");
          const buttons = [
            ...document.querySelectorAll(".topbar-right button"),
          ];
          const range = document.querySelector(".range-scroll .segmented");
          return {
            clipped: crumb.scrollWidth > crumb.clientWidth,
            toggle: face(document.querySelector(".rail-toggle")),
            gap: Math.min(
              ...buttons
                .slice(1)
                .map(
                  (b, i) =>
                    b.getBoundingClientRect().left -
                    buttons[i].getBoundingClientRect().right,
                ),
            ),
            shell: face(range),
            active: range
              .querySelector(".segmented-thumb")
              .getBoundingClientRect().height,
            quick: face(document.querySelector(".quick-switch .chip-toggle")),
            sync: document.querySelector(".chart-link").getBoundingClientRect()
              .height,
            track: document
              .querySelector(".chart-link .switch-track")
              .getBoundingClientRect().height,
          };
        });
        if (host === "hk-edge") assert(!metrics.clipped);
        assert(metrics.gap >= 4);
        assert.deepEqual(metrics.toggle, [36, 28, "none"]);
        assert.deepEqual(metrics.quick, [32, 24, "none"]);
        assert.deepEqual(metrics.shell, [40, 32, "none"]);
        assert.equal(metrics.active, 26);
        assert.equal(metrics.sync, 36);
        assert.equal(metrics.track, 18);
      }
      const theme = p.locator(".topbar-right .btn-icon").first();
      assert.deepEqual(await size(theme), [bar, bar]);
      await theme.hover();
      await p.mouse.down();
      assert.deepEqual(await size(theme), [bar, bar]);
      await p.mouse.up();
      await p.locator(".preferences").waitFor();
      await p.keyboard.press("Escape");
      await p.locator(".preferences").waitFor({ state: "hidden" });
      assert.equal(
        await p.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
        0,
      );
    }
    await p.close();
    console.log(
      "PASS",
      lang,
      "range reveal, manual scroll, fixed header and button geometry",
    );
  }
} finally {
  await browser.close();
}
