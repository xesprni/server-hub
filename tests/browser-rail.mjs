// Exercise the shared shell against a local populated monitor, including a real navigation.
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
assert(/^[a-zA-Z0-9._-]+$/.test(host) && reader);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const lang of ["zh", "en"]) {
    const p = await browser.newPage({
      viewport: { width: 984, height: 920 },
      hasTouch: true,
    });
    p.setDefaultTimeout(6000);
    await p.addInitScript((l) => {
      localStorage.setItem("hub.language", l);
      localStorage.setItem("hub.mode", l === "zh" ? "dark" : "light");
    }, lang);
    await p.goto(base + "/monitor/" + host);
    await p.locator("input[name=key]").fill(reader);
    await p.locator(".gate .btn-primary").click();
    const trigger = p.locator(".rail-toggle");
    const resize = (width) => p.setViewportSize({ width, height: 920 });
    async function check(expanded) {
      await trigger.waitFor();
      await p.waitForFunction(
        (v) =>
          document
            .querySelector(".rail-toggle")
            ?.getAttribute("aria-expanded") === String(v),
        expanded,
      );
      assert.equal(
        await trigger.getAttribute("aria-label"),
        lang === "en"
          ? expanded
            ? "Collapse sidebar"
            : "Expand sidebar"
          : expanded
            ? "收起侧栏"
            : "展开侧栏",
      );
      const result = await p.evaluate(() => {
        const rect = (s) => document.querySelector(s).getBoundingClientRect();
        const center = (s) => rect(s).y + rect(s).height / 2;
        const bar = rect(".topbar"),
          brand = rect(".brand-row"),
          rail = rect(".nav-rail"),
          btn = rect(".rail-toggle");
        const target = document.elementFromPoint(
          btn.x + btn.width / 2,
          btn.y + btn.height / 2,
        );
        return {
          width: rail.width,
          button: !!target?.closest(".rail-toggle"),
          gap: bar.x - brand.right,
          divider: bar.bottom - brand.bottom,
          center: center(".brand-mark") - center(".topbar-left"),
          top: bar.y,
          overflow: document.documentElement.scrollWidth - innerWidth,
        };
      });
      assert.equal(result.button, true);
      assert.equal(result.top, 0);
      assert.equal(result.overflow, 0);
      if (p.viewportSize().width >= 768) {
        assert.equal(result.width, expanded ? 232 : 68);
        for (const key of ["gap", "divider", "center"])
          assert.equal(result[key], 0);
      }
      console.log(lang, p.viewportSize().width, expanded, result);
    }
    await p.locator(".chart-stage").first().waitFor();
    await check(false);
    for (const width of [1240, 1239, 768, 984]) {
      await resize(width);
      await check(width >= 1240);
      assert.equal(
        await p
          .locator(".carriers-grid")
          .evaluate(
            (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
          ),
        width >= 1240 ? 4 : 2,
      );
    }
    const b = await trigger.boundingBox();
    await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await check(true);
    for (const width of [1000, 901, 900, 768, 984]) {
      await resize(width);
      await check(true);
      assert.equal(
        await p
          .locator(".carriers-grid")
          .evaluate(
            (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
          ),
        width <= 900 ? 1 : 2,
      );
    }
    await p.reload();
    await p.locator(".chart-stage").first().waitFor();
    await check(true);
    await p.evaluate(() => scrollTo(0, 600));
    assert(await p.evaluate(() => scrollY > 0));
    for (const [key, expanded] of [
      ["Space", false],
      ["Enter", true],
      ["Enter", false],
      ["Space", true],
    ]) {
      await trigger.press(key);
      await check(expanded);
    }
    await p.locator('.nav-rail a[href="/monitor"]').click();
    await p.waitForURL(base + "/monitor");
    await check(true);
    for (const width of [767, 390]) {
      await resize(width);
      await check(false);
      const close = p.locator(".brand-row button");
      for (const method of ["escape", "blur", "nested", "backdrop", "button"]) {
        await trigger.tap();
        await p.locator('.nav-rail[role="dialog"]').waitFor();
        assert.equal(await trigger.getAttribute("aria-expanded"), "true");
        assert(await close.evaluate((el) => el === document.activeElement));
        if (method === "blur") {
          await close.evaluate((el) => el.blur());
          assert(
            await p.evaluate(() => document.activeElement === document.body),
          );
        }
        if (method === "nested") {
          await p.locator(".nav-footer .nav-item").first().click();
          await p.locator("dialog[open]").waitFor();
          await p.keyboard.press("Escape");
          await p.locator("dialog[open]").waitFor({ state: "hidden" });
          assert.equal(await trigger.getAttribute("aria-expanded"), "true");
        }
        if (["escape", "blur", "nested"].includes(method))
          await p.keyboard.press("Escape");
        if (method === "backdrop") await p.touchscreen.tap(width - 10, 300);
        if (method === "button") await close.tap();
        await check(false);
        assert(await trigger.evaluate((el) => el === document.activeElement));
      }
      await trigger.tap();
      await resize(768);
      await p.locator(".main-col:not([inert])").waitFor();
      await check(true);
      assert.equal(await p.locator(".main-col[inert]").count(), 0);
    }
    await resize(1440);
    await check(true);
    await trigger.click();
    await check(false);
    await p.reload();
    await check(false);
    await resize(984);
    await check(true);
    await resize(1440);
    await check(false);
    await trigger.click();
    await check(true);
    await p.close();
    console.log(
      "PASS",
      lang,
      "rail alignment, first click, persistence, mobile focus",
    );
  }
} finally {
  await browser.close();
}
