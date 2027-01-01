import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  launch,
  portal,
  site,
  button,
  admin,
  open,
  watch,
  fill,
} from "./portal-browser.mjs";
import { buyer, shot } from "./service-fixture.mjs";
import { imports } from "../portal/src/hooks/imports.ts";
import { hub } from "./console-browser.mjs";
const qr = createRequire(import.meta.url)(process.env.QR_TOOLS + "/jsqr");
const { PNG } = createRequire(import.meta.url)(process.env.QR_TOOLS + "/pngjs");
const b = await launch();
try {
  const {
    p,
    uid,
    ids: [id, plain],
    who,
  } = await buyer(b);
  const clean = watch(p);
  assert.equal(
    await p.evaluate(
      () =>
        performance
          .getEntriesByType("resource")
          .filter((r) => /\/(home|shop|catalog|inbox)-[\w-]+\.js$/.test(r.name))
          .length,
    ),
    0,
  );
  // The authenticated account page has only the active common and account packs.
  assert.equal(
    await p.evaluate(
      () =>
        performance
          .getEntriesByType("resource")
          .filter((r) => /\/common-[\w-]+\.js$/.test(r.name)).length,
    ),
    1,
  );
  const packs = await p.evaluate(() => {
    const network = new Set(
      performance
        .getEntriesByType("resource")
        .map((r) => new URL(r.name).pathname),
    );
    return [...document.querySelectorAll('meta[name^="portal-chunk-"]')]
      .filter(
        (m) =>
          /^portal-chunk-(?:zh-CN|zh-TW|en|ja|ko|ru)-/.test(m.name) &&
          network.has("/" + m.content.split(",")[0]),
      )
      .map((m) => m.name)
      .sort();
  });
  assert.deepEqual(packs, [
    "portal-chunk-zh-CN-account",
    "portal-chunk-zh-CN-auth",
    "portal-chunk-zh-CN-common",
  ]);
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: portal,
  });
  await p.goto(portal + "/services");
  await p.locator("[data-manage]").nth(1).waitFor();
  assert.equal(await p.locator(".segmented button").count(), 5);
  await p.locator("[data-renew]").nth(1).waitFor();
  await shot(p, ".services-grid", "services");
  await p.goto(portal + "/services/" + plain);
  await p.locator(".access").waitFor();
  assert(await p.locator(".access .segmented button").first().isDisabled());
  await p.goto(portal + "/services/" + id);
  await p.locator("[data-reveal]").waitFor();
  assert.equal(await p.locator(".protected-address bdi").count(), 0);
  assert.equal(await p.locator(".setup-guide button").count(), 5);
  for (const platform of await p.locator(".setup-guide button").all()) {
    await platform.press("Enter");
    assert.equal(await p.locator(".setup-guide li").count(), 3);
  }
  await shot(p, ".access", "connection");
  const reveal = async () => {
    await p.locator("[data-reveal]").click();
    const url = await p.locator(".protected-address bdi").innerText();
    assert(url.startsWith(hub + "/"));
    assert.equal((await fetch(url)).status, 200);
    await p.locator("[data-copy]").click();
    await p.locator("[data-copy] .lucide-check").waitFor();
    assert(
      await p.evaluate(
        async (expected) => (await navigator.clipboard.readText()) === expected,
        url,
      ),
    );
    await p.evaluate(() => navigator.clipboard.writeText(""));
    await p.locator("[data-qr]").click();
    await p.locator("svg.access-code").waitFor();
    await p.evaluate(async () => {
      await Promise.all(
        document
          .querySelector("dialog")
          .getAnimations()
          .map((a) => a.finished),
      );
    });
    const png = PNG.sync.read(await p.locator("svg.access-code").screenshot());
    assert(
      qr(new Uint8ClampedArray(png.data), png.width, png.height)?.data === url,
    );
    await p.keyboard.press("Escape");
    return url;
  };
  await p.locator("[data-qr]").click();
  await p.locator("svg.access-code").waitFor();
  await p.keyboard.press("Escape");
  assert.equal(await p.locator(".protected-address bdi").count(), 0);
  const smart = await reveal();
  assert.equal(await p.locator("[data-import]").count(), 1);
  await p.locator(".access .segmented button").last().click();
  const nodes = await reveal();
  assert.equal(await p.locator("[data-import]").count(), 3);
  const name = "A & B # 設定";
  const [clash, shadow, sing] = imports(nodes, "", name).map(
    ([_, x]) => new URL(x),
  );
  assert(
    clash.searchParams.get("url") === nodes + "?format=clashmeta" &&
      clash.searchParams.get("name") === name,
  );
  assert(
    sing.searchParams.get("url") === nodes + "?format=singbox" &&
      decodeURIComponent(sing.hash.substring(1)) === name,
  );
  assert(
    await p.evaluate(
      ([uri, link]) => {
        const target = new URL(uri);
        const raw = target.pathname.slice("/sub://".length);
        return (
          target.protocol === "shadowrocket:" &&
          target.host === "add" &&
          target.pathname.startsWith("/sub://") &&
          /^[a-zA-Z0-9_-]+$/.test(raw) &&
          atob(raw.replaceAll("-", "+").replaceAll("_", "/")) ===
            link + "?format=shadowrocket"
        );
      },
      [shadow.href, nodes],
    ),
  );
  assert(!imports("javascript:alert(1)", "", name).length);
  assert(!imports(nodes + "?redirect=x", "", name).length);
  console.log(
    "PASS real smart and node downloads, two local decoded QR codes, clipboard, five guides, three URI encodings",
  );
  await p.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    }),
  );
  await p.locator("[data-copy]").click();
  const manual = p.locator(".link-tools input[readonly]");
  assert((await manual.inputValue()) === nodes);
  await p.locator("[data-reveal]").click();
  assert.equal(await manual.count(), 0);
  await p.evaluate(() => delete navigator.clipboard);
  await p.setViewportSize({ width: 1440, height: 900 });
  let previous = nodes;
  for (const kind of ["rotate", "reset"]) {
    await p.locator("[data-risk=" + kind + "]").click();
    const confirm = p.locator("[data-confirm]");
    assert(await confirm.isDisabled());
    const modal = p.locator("dialog[open]");
    await modal.evaluate(async (el) =>
      Promise.all(el.getAnimations().map((a) => a.finished)),
    );
    const box = await modal.boundingBox();
    assert(
      Math.abs(box.x + box.width / 2 - 720) < 1 &&
        Math.abs(box.y + box.height / 2 - 450) < 1,
    );
    assert(
      await modal.evaluate(
        (el) =>
          el.contains(document.activeElement) &&
          getComputedStyle(el, "::backdrop").backgroundColor !==
            "rgba(0, 0, 0, 0)",
      ),
    );
    assert.equal(
      await p
        .locator(".protected-address bdi,svg.access-code,dialog bdi")
        .count(),
      0,
    );
    if (process.env.P3_EVIDENCE)
      await p.screenshot({
        path: process.env.P3_EVIDENCE + "/" + kind + ".png",
        clip: { x: 320, y: 190, width: 800, height: 520 },
        animations: "disabled",
      });
    if (kind === "reset") await shot(p, ".confirm-access", "confirmation");
    await p.locator("dialog input[type=checkbox]").check();
    const originalPage = p.url();
    const activeDialog = await p.locator("dialog[open]").elementHandle();
    await confirm.click();
    const next = await p.locator("dialog bdi").innerText();
    // Compare the browser clipboard with the live result inside the same
    // modal. Keep the capability out of logs, screenshots and assertions.
    const copy = p.locator("dialog[open] [data-copy]");
    try {
      await copy.click();
      await copy.locator(".lucide-check").waitFor();
      assert(
        await activeDialog.evaluate(
          async (el) =>
            el.isConnected &&
            el.open &&
            el.querySelector("bdi").textContent ===
              (await navigator.clipboard.readText()),
        ),
      );
      assert.equal(p.url(), originalPage);
    } finally {
      await p.evaluate(() => navigator.clipboard.writeText(""));
      await activeDialog.dispose();
    }
    console.log(
      "PASS",
      kind,
      "copies the new link in the original open dialog",
    );
    assert(next !== previous);
    assert.equal((await fetch(previous)).status, 404);
    assert.equal((await fetch(next)).status, 200);
    assert.equal((await fetch(smart)).status, 404);
    if (kind === "reset")
      assert.match(
        await p.locator("dialog [role=status]").innerText(),
        /等待节点/,
      );
    await p.keyboard.press("Escape");
    await p.locator("dialog").waitFor({ state: "detached" });
    assert(
      await p
        .locator("[data-risk=" + kind + "]")
        .evaluate((el) => document.activeElement === el),
    );
    previous = next;
  }
  assert(
    !(await p.evaluate(() =>
      [localStorage, sessionStorage].some((s) =>
        Object.values(s).some((v) => /subscribe\/|routing\/download/.test(v)),
      ),
    )),
  );
  execFileSync("python3", ["tests/shop_browser_fixture.py", uid, "alerts"]);
  await button(p, "站内消息").click();
  await p.locator(".recent-mail .mail-row").nth(4).waitFor();
  assert.equal(await p.locator(".recent-mail .mail-row").count(), 5);
  await p.locator(".recent-mail .mail-row").first().click();
  await p.locator(".mail-panel").waitFor();
  await p.locator(".mail-row[aria-pressed=true][data-unread=false]").waitFor();
  await button(p, "全部已读").click();
  await p.locator(".bell-count").waitFor({ state: "detached" });
  assert.deepEqual(await p.locator(".mail-tabs button").allTextContents(), [
    "全部",
    "未读",
    "系统公告",
    "订单与账单",
    "到期与安全",
  ]);
  const [filtered] = await Promise.all([
    p.waitForResponse((r) => {
      const url = new URL(r.url());
      return (
        url.pathname === "/api/inbox" &&
        url.searchParams.get("filter") === "alerts"
      );
    }),
    p.locator("[data-filter=alerts]").click(),
  ]);
  assert.equal(filtered.status(), 200);
  const page = await filtered.json();
  assert.equal(page.total, 4);
  assert.equal(page.unread, 0);
  assert(page.items.every((m) => m.read));
  await p.locator("[data-filter=alerts][aria-pressed=true]").waitFor();
  const alerts = p.locator(".mail-list .mail-row");
  await alerts.nth(3).waitFor();
  assert.equal(await alerts.count(), 4);
  for (const name of [
    "套餐即将到期",
    "已用完本期流量",
    "订阅链接已重置",
    "已请求更换节点凭据",
  ]) {
    assert.equal(await alerts.filter({ hasText: name }).count(), 1);
  }
  await alerts.filter({ hasText: "已请求更换节点凭据" }).click();
  await p.locator(".mail-panel").waitFor();
  await shot(p, ".inbox", "inbox");
  console.log(
    "PASS both confirmations, immediate URL revocation, no persistent secret, bell, newest five, read and mark-all",
  );
  const a = await open(b, admin, "/commerce/customers");
  const aclean = watch(a);
  assert.equal(await a.locator(".nav-rail nav a").count(), 14);
  const customer = () =>
    a.locator(".commerce-row").filter({ hasText: who.email }).click();
  await customer();
  const target = a.locator('[data-service="' + id + '"]');
  await target.locator("a").click();
  await a.locator('a[href*="commerce/customers?customer="]').click();
  await target.waitFor();
  for (const act of ["停用服务", "恢复服务"]) {
    await button(target, act).click();
    await fill(target, "reason", "review");
    await target.locator("button[type=submit]").click();
    await a.locator(".commerce-body").waitFor({ state: "detached" });
    await p.goto(portal + "/services/" + id);
    await p
      .locator(act === "停用服务" ? '[data-stage="paused"]' : "[data-reveal]")
      .waitFor();
    await customer();
  }
  const langs = ["zh-CN", "zh-TW", "en", "ja", "ko", "ru"];
  const publish = async (name) => {
    const form = a.locator(".commerce-body form");
    for (const lang of langs) {
      await fill(form, lang + "-title", name + " " + lang);
      await fill(form, lang + "-body", "Local " + lang);
    }
    await fill(form, "reason", "test");
    await form.locator("[type=submit]").click();
    await form.waitFor({ state: "detached" });
  };
  await a.locator("[data-notify]").click();
  await a.locator("[data-direct] select").selectOption("service");
  await fill(a, "target_id", id);
  await publish("Direct");
  await a.goto(site + "/commerce/plans");
  await a.locator("[data-announcements]").click();
  await button(a, "新建公告").click();
  await publish("Broadcast");
  await a.locator("[data-notice]").first().click();
  await a.locator("[data-notice-action=edit]").click();
  await publish("Update");
  for (const op of ["publish", "withdraw"]) {
    await a.locator("[data-notice]").first().click();
    await a.locator("[data-notice-action=" + op + "]").click();
    await fill(a, "reason", "test");
    await a.locator(".commerce-body [type=submit]").click();
    await a.locator(".commerce-body").waitFor({ state: "detached" });
    await p.goto(portal + "/account?tab=inbox&filter=system");
    await p.locator(".mail-row").filter({ hasText: "Direct" }).waitFor();
    assert.equal(
      await p.locator(".mail-row").filter({ hasText: "Update" }).count(),
      Number(op === "publish"),
    );
  }
  await p.locator(".mail-row").first().click();
  await p.locator(".mail-panel a").click();
  await p.waitForURL(portal + "/services/" + id);
  clean();
  aclean();
  console.log(
    "PASS operator dual links, pause and restore, targeted CTA, six-locale draft edit, publication and withdrawal",
  );
} finally {
  await b.close();
}
