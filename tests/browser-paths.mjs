// A populated local monitor. Rotate the snapshot while the plot data stays put.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  CONSOLE_ORIGIN: base,
  TEST_HOST: host,
  TEST_VIEWER: reader,
} = process.env;
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(/^[a-zA-Z0-9._-]+$/.test(host) && reader);
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  ignoreDefaultArgs: ["--hide-scrollbars"],
});
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  p.setDefaultTimeout(8000);
  await p.addInitScript(() => localStorage.setItem("hub.language", "en"));
  const codes = ["ct", "cu", "cm", "bgp"];
  const states = ["Healthy", "Down", "Slow", "Loss", "Missing"];
  const limits = [150, 5, 123456.75, 80, 123456789];
  let step = 0;
  await p.route("**/monitor-overview?host=" + host, async (route) => {
    const response = await route.fetch();
    const [row] = await response.json();
    row.probes = codes;
    row.thresholds = {};
    row.online = true;
    row.lines = codes.map((source, i) => {
      const k = (step + i) % states.length;
      const limit = step ? limits[k] : 150;
      row.thresholds[source] = limit;
      return {
        source,
        at: k === 4 ? null : row.at,
        ok: k !== 1,
        loss: k === 3 ? 0.2 : 0,
        ms: k === 2 ? limit + 1 : 1,
      };
    });
    await route.fulfill({ response, json: [row] });
  });
  await p.goto(base + "/monitor/" + host);
  await p.locator("input[name=key]").fill(reader);
  await p.locator(".gate .btn-primary").click();
  const cards = p.locator(".carriers-grid .carrier-card");
  await cards.nth(3).waitFor();
  await p
    .locator(".workspace")
    .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  for (const width of [1440, 1366, 1680, 984, 390]) {
    await p.setViewportSize({ width, height: 1000 });
    let previous;
    for (step = 0; step <= states.length; step++) {
      await p.locator(".topbar-right button").last().click();
      await p.waitForFunction(
        ({ state, limit }) => {
          const head = document.querySelector(".carrier-head-left");
          return (
            head?.querySelector(".status-pill").innerText === state &&
            head.querySelector(".header-note").innerText ===
              "Limit " + limit + " ms"
          );
        },
        { state: states[step % 5], limit: step ? limits[step % 5] : 150 },
      );
      const positions = await cards.evaluateAll((els) =>
        els.map((el) => {
          const box = (n) => n.getBoundingClientRect();
          const head = el.querySelector(".carrier-card-head");
          const elements = el.querySelectorAll(
            ".carrier-title,.carrier-code,.status-pill,.header-note",
          );
          for (const n of elements)
            if (
              n.scrollWidth > n.clientWidth + 1 ||
              box(n).right > box(head).right
            )
              throw Error("Clipped " + n.innerText);
          const rows = [
            box(head).height,
            ...Array.from(
              el.querySelectorAll(
                ".carrier-title,.status-pill,.chart-stage,.chart-pane button",
              ),
              (n) => box(n).top + scrollY,
            ),
          ];
          return { top: box(el).top + scrollY, rows };
        }),
      );
      for (const { top, rows } of positions)
        assert.deepEqual(rows, positions.find((card) => card.top === top).rows);
      if (previous) assert.deepEqual(positions, previous);
      previous = positions;
    }
    console.log(
      "PASS",
      width,
      "aligned headings, stages and expand buttons across snapshot changes",
    );
  }
} finally {
  await browser.close();
}
