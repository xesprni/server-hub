import { IntlMessageFormat } from "../portal/node_modules/intl-messageformat/index.js";
import assert from "node:assert/strict";
import { buyer, shot } from "./service-fixture.mjs";
import { launch, portal, watch, json } from "./portal-browser.mjs";
import { readFile } from "node:fs/promises";
const b = await launch();
const languages = ["zh-CN", "zh-TW", "en", "ja", "ko", "ru"];
const namespaces = [
  "common",
  "account",
  "catalog",
  "home",
  "auth",
  "shop",
  "inbox",
];
let count = 0;
async function inspect(p, url, selector, lang, theme, rtl = false) {
  await p.goto(portal + url, { waitUntil: "domcontentloaded" });
  await p.locator(selector).first().waitFor();
  await p.evaluate(
    async (dir) => {
      document.documentElement.dir = dir;
      await document.fonts.ready;
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
    },
    rtl ? "rtl" : "ltr",
  );
  assert.equal(await p.locator("html").getAttribute("lang"), lang);
  assert.equal(await p.locator("html").getAttribute("data-theme"), theme);
  const errors = await p.evaluate(() => {
    const issues = [];
    if (document.documentElement.scrollWidth > innerWidth)
      issues.push("document");
    for (const el of document.querySelectorAll(
      "main button,main a,main h1,main h2,main .panel,.tools>*,.bar nav a, main [role=progressbar],main .segmented,main .mail-row",
    )) {
      const r = el.getBoundingClientRect();
      if (
        r.width &&
        (r.left < -0.5 ||
          r.right > innerWidth + 0.5 ||
          (el.clientWidth && el.scrollWidth > el.clientWidth + 2))
      )
        issues.push(
          el.tagName +
            "." +
            el.className +
            " " +
            el.scrollWidth +
            " " +
            el.clientWidth,
        );
    }
    return issues;
  });
  assert.deepEqual(
    errors,
    [],
    [lang, theme, p.viewportSize().width, selector, errors.join("/")].join(" "),
  );
  count++;
}
async function locale(lang) {
  const messageSets = {};
  for (const pack of namespaces) {
    const names = await Promise.all(
      [lang, "en"].map(async (l) =>
        JSON.parse(
          await readFile(
            new URL(
              "../portal/locales/" + l + "/" + pack + ".json",
              import.meta.url,
            ),
            "utf8",
          ),
        ),
      ),
    );
    assert.deepEqual(
      Object.keys(names[0]).sort(),
      Object.keys(names[1]).sort(),
    );
    for (const key of Object.keys(names[0])) {
      const marks = (t) => {
        const fmt = new IntlMessageFormat(t, lang);
        for (const n of [0, 1, 2, 5, 11, 21])
          assert.equal(
            typeof fmt.format({
              n,
              count: n,
              city: "Test",
              date: "day",
              amount: "1",
              name: "A",
              client: "B",
              email: "a",
              lang: "lo",
            }),
            "string",
          );
        return fmt
          .getAst()
          .filter((part) => part.type > 0 && part.type < 7)
          .map((part) => part.value)
          .sort();
      };
      assert.deepEqual(
        marks(names[0][key]),
        marks(names[1][key]),
        lang + pack + key,
      );
    }
    messageSets[pack] = names[0];
  }
  const { p, ids, orders } = await buyer(b, lang, false);
  const verify = watch(p);
  const data = await json("/site-config?lang=" + lang);
  assert.equal(data.resolved_locale, lang);
  const first = await json("/products?lang=" + lang);
  const detail = "/services/" + ids[0];
  const pages = [
    ["/", ".hero"],
    ["/products", ".plan"],
    ["/products/" + first[0].slug, "[data-buy]"],
    ["/services", ".service"],
    [detail, "[data-reveal]"],
    ["/finance?order=" + orders[0], ".receipt"],
    ["/account?tab=inbox", ".mail-row"],
    ["/account/security", ".device"],
    ["/checkout?fund=125", "[data-channel]"],
  ];
  for (const width of [390, 984, 1440]) {
    await p.setViewportSize({ width, height: width === 390 ? 844 : 920 });
    for (const theme of ["light", "dark"]) {
      await p.evaluate((t) => localStorage.setItem("portal-theme", t), theme);
      for (const [path, s] of pages) {
        await inspect(p, path, s, lang, theme);
        if (
          path === detail &&
          lang === "ru" &&
          width === 390 &&
          theme === "dark"
        )
          await shot(p, ".workbench", "russian");
      }
      if (lang === "en")
        for (const [path, s] of pages.slice(3, 5))
          await inspect(p, path, s, lang, theme, true);
    }
  }
  verify();
  await p.close();
  console.log("PASS", lang, "two themes, three widths, nine screens");
}
try {
  for (let i = 0; i < 6; i += 2)
    await Promise.all(languages.slice(i, i + 2).map(locale));
  assert.equal(count, 336);
  console.log(
    "PASS",
    count,
    "service and localization checks including twelve RTL screens",
  );
} finally {
  await b.close();
}
