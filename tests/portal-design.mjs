import { launch, portal, watch } from "./portal-browser.mjs";
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
const b = await launch();
const directory = process.env.P1_SCREENSHOTS;
if (directory) await mkdir(directory, { recursive: true, mode: 0o700 });
try {
  for (const lang of ["zh-CN", "zh-TW", "en"]) {
    const copy = JSON.parse(
      await readFile(
        new URL("../portal/locales/" + lang + "/common.json", import.meta.url),
        "utf8",
      ),
    );
    const p = await b.newPage({
      locale: lang,
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1.25,
    });
    const clean = watch(p);
    await p.addInitScript(() => {
      localStorage.removeItem("portal-theme");
      window.draws = 0;
      window.topEdge = Infinity;
      window.alpha = 1;
      const ellipse = CanvasRenderingContext2D.prototype.ellipse;
      CanvasRenderingContext2D.prototype.ellipse = function (...args) {
        window.draws++;
        window.alpha = this.globalAlpha;
        window.topEdge = Math.min(window.topEdge, args[1] - args[3]);
        return ellipse.apply(this, args);
      };
    });
    for (const mode of ["light", "dark"]) {
      await p.emulateMedia({
        colorScheme: mode,
        reducedMotion: "no-preference",
      });
      await p.goto(portal + "/?lang=" + lang);

      await p.locator(".stage").waitFor();
      await p.evaluate(() => document.fonts.ready);
      assert.equal(await p.locator("html").getAttribute("data-theme"), mode);
      const result = await p.evaluate(() => {
        const el = document.querySelector("canvas");
        return {
          alpha: window.alpha,
          top: window.topEdge,
          bottom: document.querySelector(".hero>p").getBoundingClientRect()
            .bottom,
          rounded:
            el.width === Math.round(el.clientWidth * 1.25) &&
            el.height === Math.round(el.clientHeight * 1.25),
          overflow: document.documentElement.scrollWidth - innerWidth,
        };
      });
      assert(
        result.rounded &&
          result.overflow === 0 &&
          Math.abs(result.alpha - 0.45) < 0.001,
      );
      assert(
        result.top - 17 > result.bottom,
        lang + " " + JSON.stringify(result),
      );
      if (directory && lang === "zh-CN")
        await p.screenshot({
          path: directory + "/hero-" + mode + ".png",
          scale: "css",
        });
      const frames = await p.evaluate(() => {
        Object.defineProperty(document, "hidden", {
          configurable: true,
          value: true,
        });
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("resize"));
        window.dispatchEvent(new Event("scroll"));
        return window.draws;
      });
      await p.waitForTimeout(150);
      assert.equal(await p.evaluate(() => window.draws), frames);
      await p.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await p.waitForFunction((n) => window.draws > n, frames);
      const before = await p.evaluate(() => {
        const el = document.querySelector("canvas");
        el.style.inlineSize = "0px";
        el.style.blockSize = "0px";
        window.dispatchEvent(new Event("resize"));
        return window.draws;
      });
      await p.waitForTimeout(130);
      assert.equal(await p.evaluate(() => window.draws), before);
      await p.evaluate(() => {
        document.querySelector("canvas").removeAttribute("style");
        window.dispatchEvent(new Event("resize"));
        scrollTo(0, 120);
      });
      await p.waitForFunction(
        () =>
          parseFloat(
            document
              .querySelector(".ambient")
              .style.getPropertyValue("--drift"),
          ) < 0,
      );
      await p.locator('.hero a[href="/products"]').click();
      await p.locator(".plan").first().waitFor();
      assert.equal(await p.locator(".plan.featured").count(), 1);
      assert.equal(
        await p
          .locator(".ambient")
          .evaluate((el) => el.style.getPropertyValue("--drift")),
        "",
      );
      await p.emulateMedia({ reducedMotion: "reduce" });
      for (const area of ["services", "finance"]) {
        await p.goto(portal + "/" + area + "?lang=" + lang);
        await p.locator(".notice p").waitFor();
        assert.equal(
          await p.locator(".notice p").innerText(),
          copy[area + "Guest"],
        );
        assert.notEqual(copy[area + "Guest"], copy.signInText);
        assert.equal(
          await p.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
          0,
        );
      }
      assert.notEqual(copy.financeGuest, copy.servicesGuest);
      clean();
      console.log(
        "PASS",
        lang,
        mode,
        "mobile copy clearance, frame lifecycle, recommendation and guest guidance",
      );
    }
    await p.close();
  }
} finally {
  await b.close();
}
