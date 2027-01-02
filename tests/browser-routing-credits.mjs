import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

export async function checkCredits(page) {
  const credits = page.locator(".net-credits");
  await credits.waitFor();
  const notice = page.locator('a.net-notice[href="/THIRD_PARTY_NOTICES.md"]');
  assert(await notice.isVisible());
  const response = await page.request.get(
    new URL(await notice.getAttribute("href"), page.url()).href,
    { maxRedirects: 0 },
  );
  assert.equal(response.status(), 200);
  assert(
    (await response.body()).equals(await readFile("THIRD_PARTY_NOTICES.md")),
  );
  for (const [name, url, file, terms] of [
    [
      "RIPE NCC",
      "https://www.ripe.net/ris",
      "RIPE-RIS.txt",
      "https://www.ripe.net/analyse/internet-measurements/routing-information-service-ris/commercial-use/",
    ],
    [
      "RouteViews",
      "https://www.routeviews.org/",
      "RouteViews.txt",
      "https://www.routeviews.org/routeviews/licenses/",
    ],
  ]) {
    const mark = credits.getByRole("link", { name, exact: true });
    assert.equal(await mark.getAttribute("href"), url);
    const logo = mark.locator("img");
    const info = await logo.evaluate(async (img) => {
      await img.decode();
      const box = img.getBoundingClientRect();
      return {
        local: new URL(img.currentSrc).origin === location.origin,
        ratio: box.width / box.height,
        original: img.naturalWidth / img.naturalHeight,
        width: box.width,
        url: img.currentSrc,
        size: [img.naturalWidth, img.naturalHeight],
      };
    });
    assert(info.local && Math.abs(info.ratio - info.original) < 0.01);
    const filename = name === "RIPE NCC" ? "RIPE-NCC" : "RouteViews";
    assert.match(
      new URL(info.url).pathname,
      new RegExp("^/assets/" + filename + "-[\\w-]{8}\\.png$"),
    );
    assert.deepEqual(
      info.size,
      filename === "RIPE-NCC" ? [1321, 395] : [640, 632],
    );
    const fileResponse = await page.request.get(info.url, { maxRedirects: 0 });
    assert.equal(fileResponse.status(), 200);
    assert.equal(fileResponse.headers()["content-type"], "image/png");
    assert(
      (await fileResponse.body()).equals(
        await readFile("LICENSES/" + filename + ".png"),
      ),
    );
    if (name === "RIPE NCC") assert(info.width >= 160);
    const details = mark.locator("..").locator("details");
    await details.locator("summary").focus();
    await page.keyboard.press("Enter");
    assert(await details.locator("p").isVisible());
    const credit = mark.locator("..").locator(".net-credit");
    assert(await credit.isVisible());
    const text = (await details.locator("p").textContent()).trim();
    assert.equal(
      name === "RouteViews" ? (await credit.textContent()) + "\n" + text : text,
      (await readFile("LICENSES/" + file, "utf8")).trim(),
    );
    assert.equal(await details.locator("a").getAttribute("href"), terms);
  }
  for (const width of [360, 390, 984, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    assert(
      await credits.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
  }
  console.log(
    "PASS both local network credits, links, keyboard, 360/390/984/1440",
  );
}
