// One disposable display grant. The operator identity never enters this browser.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { launch, call, clean, host } from "./console-browser.mjs";

const { DISPLAY_ORIGIN: site, TEST_GROUP: group } = process.env;
assert.match(site, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(group && host);
const name = "screen-" + randomUUID().slice(0, 10);
const { key } = await call("/display-grants", {
  name,
  groups: [group],
  days: 1,
});
const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(9000);
  const resources = [],
    streams = [];
  page.on("request", (r) => resources.push(r.url()));
  page.on("websocket", (ws) => streams.push(ws.url()));
  // Exercise the standard popup fallback deterministically.
  await page.addInitScript(() =>
    Object.defineProperty(window, "documentPictureInPicture", {
      value: undefined,
    }),
  );
  await page.goto(site);
  await page.locator("input").fill(key);
  await page.locator("#submit").click();
  await page.locator("article").first().waitFor();
  assert.equal(await page.locator("input").inputValue(), "");
  assert.equal(await page.locator("#accent").count(), 0);
  assert(await clean(page));
  assert(!(await page.locator("section").innerText()).includes(host));
  assert.equal(
    await page.locator("article").first().locator("dl dd").count(),
    3,
  );
  assert(
    resources.every(
      (r) =>
        r.startsWith(site + "/") &&
        ["/", "/board.css", "/widget.js", "/board.js"].includes(
          new URL(r).pathname,
        ),
    ),
  );
  for (const size of [390, 984, 1366, 1440]) {
    await page.setViewportSize({ width: size, height: 900 });
    assert(await clean(page));
  }
  for (const mode of ["light", "dark"]) {
    if ((await page.locator("html").getAttribute("data-theme")) !== mode)
      await page.locator("#theme").click();
    assert.equal(await page.locator("html").getAttribute("data-theme"), mode);
  }
  await page.locator("#lang").click();
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  const popup = page.waitForEvent("popup");
  await page.locator("#widget").click();
  const mirror = await popup;
  await mirror.locator("article").first().waitFor();
  assert.equal(await mirror.locator("button,input,select").count(), 0);
  assert.equal(
    await mirror.locator("article").count(),
    await page.locator("article").count(),
  );
  assert(!(await mirror.locator("body").innerText()).includes(host));
  const closed = mirror.waitForEvent("close");
  await call("/display-grants/" + name + "/revoke", {});
  await closed;
  await page.locator("form").waitFor();
  assert.equal(await page.locator("article").count(), 0);
  assert.deepEqual(streams, [site.replace("http:", "ws:") + "/stream"]);
  console.log(
    "PASS isolated display, anonymous fields, theme and language, one stream, popup cleanup on real revocation",
  );
} finally {
  await browser.close();
}
