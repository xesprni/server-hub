import assert from "node:assert/strict";
import { launch, open, site, host, admin, button } from "./console-browser.mjs";
const browser = await launch();
try {
  for (const [width, height, lang, theme] of [
    [1440, 900, "zh", "light"],
    [1366, 768, "en", "dark"],
    [984, 900, "en", "light"],
    [390, 844, "zh", "dark"],
  ]) {
    const p = await open(
      browser,
      process.env.TEST_VIEWER,
      "/hosts",
      width,
      theme,
      lang,
    );
    await p.setViewportSize({ width, height });
    await p.goto(site + "/monitor?mode=map#map");
    await p.locator(".map-svg").waitFor();
    const verify = async () => {
      await p.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
      );
      const m = await p.evaluate(() => {
        const rect = (s) => document.querySelector(s).getBoundingClientRect();
        return {
          scroll: scrollY,
          top: rect(".nav-rail").top,
          bottom: rect(".nav-rail").bottom,
          shell: rect(".app-shell").bottom,
          map: rect(".map-shell").top,
          bar: rect(".topbar").bottom,
          width: document.documentElement.scrollWidth,
        };
      });
      assert.equal(m.width, width);
      assert(m.shell >= height - 1, JSON.stringify(m));
      if (width >= 768) {
        assert(
          Math.abs(m.top) < 1 && Math.abs(m.bottom - height) < 1,
          JSON.stringify(m),
        );
      } else assert(await p.locator(".nav-rail").evaluate((n) => n.inert));
      return m;
    };
    const m = await verify();
    assert(
      m.scroll > 0 && m.map >= m.bar - 1 && m.map < height,
      JSON.stringify(m),
    );
    await p.locator(".map-controls button").nth(1).click();
    await verify();
    await p.locator(".cities button").nth(1).click();
    await verify();
    await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await verify();
    console.log(
      "PASS anchored map and region changes",
      width,
      lang,
      theme,
      "rail top",
      m.top,
      "bottom",
      m.bottom,
    );
    await p.close();
  }
  for (const [lang, theme] of [
    ["zh", "dark"],
    ["en", "light"],
  ]) {
    const p = await open(
      browser,
      admin,
      "/monitor/" + host + "?tab=deployments",
      390,
      theme,
      lang,
    );
    const nav = p.locator(".host-workbench .context-tabs");
    await nav.waitFor();
    const tabs = nav.locator("a");
    assert.equal(await tabs.count(), 5);
    assert(
      await nav.evaluate((n) => {
        const box = n.getBoundingClientRect(),
          links = Array.from(n.children).map((el) =>
            el.getBoundingClientRect(),
          );
        return (
          new Set(links.map((r) => r.top)).size === 1 &&
          links.at(-1).right <= box.right + 1 &&
          document.documentElement.scrollWidth === 390
        );
      }),
    );
    await tabs.first().focus();
    await p.keyboard.press("Enter");
    await p.locator(".chart-stage").first().waitFor();
    assert.equal(await nav.evaluate((n) => n.scrollLeft), 0);
    await p.goto(site + "/nodes");
    await button(p, lang === "zh" ? "就绪详情" : "Readiness")
      .first()
      .click();
    const fields = p.locator("dialog .record-fields");
    await fields.first().waitFor();
    for (const [id, translated] of [
      ["kernel_running", "内核运行状态"],
      ["protocol", "协议"],
      ["release_floor", "发布编号下界"],
      ["synced", "最近同步时间"],
    ]) {
      const term = fields.locator("dt").filter({ hasText: id });
      assert.equal(await term.locator("code").textContent(), id);
      if (lang === "zh") assert((await term.innerText()).includes(translated));
    }
    assert(
      await p
        .locator(".hub-drawer")
        .evaluate((n) => n.scrollWidth <= n.clientWidth),
    );
    console.log(
      "PASS phone single row, deep tab reveal, keyboard and node labels",
      lang,
      theme,
    );
    await p.close();
  }
} finally {
  await browser.close();
}
