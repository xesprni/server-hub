// Optional smoke for an isolated populated fleet. No test fixtures in production.
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  TEST_HUB: hub,
  CONSOLE_ORIGIN: base,
  TEST_VIEWER: reader,
} = process.env;
for (const endpoint of [hub, base])
  assert.match(endpoint, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(reader && reader.length >= 32);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const width of [390, 984, 1440]) {
    const phone = width === 390;
    const p = await browser.newPage({
      viewport: { width, height: 920 },
      isMobile: phone,
      hasTouch: phone,
      locale: "zh-CN",
    });
    p.setDefaultTimeout(7000);
    const click = async (el) => {
      if (phone) await el.tap();
      else {
        await el.focus();
        await p.keyboard.press("Enter");
      }
    };
    const label = (text) => p.getByRole("button", { name: text, exact: true });
    const requests = [];
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.name));
    p.on("response", (r) => {
      if (r.url().startsWith(hub)) requests.push(new URL(r.url()).pathname);
    });
    await p.addInitScript(() => {
      window.animations = [];
      document.addEventListener("animationstart", (e) =>
        window.animations.push(e.animationName),
      );
    });
    await p.goto(base + "/monitor");
    await p.locator("input[type=password]").fill(reader);
    // Cards become visible before the fleet socket ticket is necessarily
    // ready. Count starts as well, so a duplicate in flight cannot pass.
    const isTicket = (r) =>
      r.method() === "POST" &&
      r.url() === hub + "/monitor-fleet-ticket" &&
      r.frame() === p.mainFrame();
    let started = 0;
    p.on("request", (r) => {
      if (isTicket(r)) started++;
    });
    const [ticket] = await Promise.all([
      p.waitForResponse((r) => isTicket(r.request())),
      click(label("登录")),
    ]);
    assert.equal(await ticket.finished(), null);
    assert(ticket.ok());
    const list = p.locator(".fleet-list tbody tr");
    await list.first().waitFor();
    const count = await list.count();
    await click(label("条形"));
    const cards = p.locator(".machine");
    await cards.first().waitFor();
    const n = await cards.count();
    assert.ok(n > 1);
    assert.equal(n, count);
    // Measure in-flight frames, before Playwright could wait for a panel to settle.
    const drawer = await p
      .locator(".topbar-right [aria-label='外观与语言']")
      .evaluate(async (button) => {
        button.click();
        const frames = [];
        const tick = () =>
          new Promise((resolve) => requestAnimationFrame(resolve));
        for (let i = 0; i < 4; i++) {
          await tick();
          const panel = document.querySelector(".hub-dialog:has(.preferences)");
          if (!panel) continue;
          const targets = panel.querySelectorAll(
            ".preferences [data-dismiss],.preferences select,.preferences .select-wrap>svg",
          );
          frames.push(
            targets.length === 8 &&
              [panel, ...targets].every((n) => {
                const r = n.getBoundingClientRect();
                return (
                  r.width > 0 &&
                  r.left >= 0 &&
                  r.top >= 0 &&
                  r.right <= innerWidth &&
                  r.bottom <= innerHeight
                );
              }),
          );
        }
        return frames;
      });
    assert.ok(drawer.length && drawer.every(Boolean));
    await p.keyboard.press("Escape");
    await p.getByRole("dialog").waitFor({ state: "hidden" });
    await click(label("环形"));
    await p.locator(".gauge circle").first().waitFor();
    await click(label("列表"));
    await click(label("条形"));
    await p.getByLabel("搜索主机", { exact: true }).fill("no/host");
    assert.equal(await cards.count(), 0);
    await p.getByLabel("搜索主机", { exact: true }).fill("");
    assert.equal(await cards.count(), n);
    assert.equal(requests.filter((x) => x === "/monitor-overview").length, 1);
    assert.equal(started, 1);
    assert.equal(
      requests.filter((x) => x === "/monitor-fleet-ticket").length,
      1,
    );
    const route = await cards.first().getAttribute("href");
    await click(cards.first());
    await p.waitForURL(base + route);
    const cpu = label("放大CPU 使用率");
    await cpu.waitFor();
    await p.getByText(/近期汇总|此时段暂无历史样本/).waitFor();
    await click(cpu);
    await p.getByRole("dialog").waitFor();
    await p.keyboard.press("Escape");
    await p.getByRole("dialog").waitFor({ state: "hidden" });
    // The overview has now unmounted. Include requests started during exit.
    assert.equal(started, 1);
    assert.equal(
      requests.filter((x) => x === "/monitor-fleet-ticket").length,
      1,
    );
    assert.equal(requests.filter((x) => x === "/metrics/trends").length, 1);
    if (width === 984) {
      const rects = await p
        .locator(".charts.lines section")
        .evaluateAll((items) => items.map((i) => i.getBoundingClientRect().y));
      if (rects.length === 4) assert.equal(new Set(rects).size, 2);
    }
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    const animated = await p.evaluate(() => [...new Set(window.animations)]);
    assert.ok(animated.includes("viewReveal"));
    await p.emulateMedia({ reducedMotion: "reduce" });
    await click(label("7 天"));
    await click(cpu);
    assert.equal(await p.evaluate(() => document.getAnimations().length), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      width,
      phone ? "touch" : "keyboard",
      n,
      "hosts, one overview and shared history, reduced motion",
      animated.join(","),
    );
    await p.close();
  }
} finally {
  await browser.close();
}
