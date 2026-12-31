// Loopback lab with a bound plan, a scoped reviewer, a writer whose menu
// hides subscriptions, and a subscription outside the writer's business group.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  TEST_HUB: hub,
  CONSOLE_ORIGIN: site,
  TEST_ROUTING_REVIEWER: reviewer,
  TEST_HIDDEN_WRITER: hidden,
  TEST_ROUTING_WRITER: writer,
  TEST_FOREIGN_SUBSCRIPTION: foreign,
} = process.env;
for (const url of [hub, site]) assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(reviewer && hidden && writer && /^[1-9]\d*$/.test(foreign));
const result = await fetch(hub + "/routing/plans", {
  headers: { Authorization: "Bearer " + writer },
  redirect: "error",
});
assert(result.ok);
const plan = (await result.json()).find(
  (x) =>
    x.enabled &&
    x.spec.proxyGroups?.length &&
    x.spec.groupSubscription &&
    x.health?.state === "ready",
);
assert(plan);
const sub = plan.spec.groupSubscription;
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const [key, write, nav] of [
    [reviewer, false, true],
    [hidden, true, false],
    [writer, true, true],
  ]) {
    const p = await browser.newPage({
      viewport: { width: 984, height: 920 },
      locale: "zh-CN",
    });
    let writes = 0;
    p.on("request", (r) => {
      if (r.method() !== "GET" && /\/routing\/(plans|links)/.test(r.url()))
        writes++;
    });
    p.setDefaultTimeout(8000);
    await p.goto(site + "/routing?view=groups&plan=" + plan.id);
    await p.locator("[name=key]").fill(key);
    const verified = p.waitForResponse(
      (r) =>
        r.url() === hub + "/routing/preview" && r.request().method() === "POST",
    );
    await p.locator("[name=key]").press("Enter");
    const preview = await (await verified).json();
    assert(preview.groupResolution.authorized && preview.groupPreview);
    const links = p.locator('a[href^="/subscriptions"]');
    const panel = p.locator(".pg-work");
    const fragment = panel.locator("pre.rt-order-code");
    await fragment.waitFor({ state: "attached" });
    assert(
      (await fragment.textContent()).trim() === preview.groupPreview.trim(),
    );
    assert.equal(
      !!(await panel.locator('select[aria-label="节点授权订阅"]').count()),
      write,
    );
    assert.equal(!!(await p.locator(".rt-title button").count()), write);
    assert.equal(!!(await links.count()), nav);
    await p.locator(".rt-tabs nav button").nth(2).click();
    await p.locator(".rt-share").first().waitFor();
    assert.equal(!!(await links.count()), nav);
    if (!write) assert.equal(await p.locator(".rt-share button").count(), 0);
    else {
      await p.locator(".rt-title button").click();
      const dialog = p.locator(".rt-dialog");
      await dialog
        .getByRole("button", { name: "节点 + 规则", exact: true })
        .click();
      await dialog
        .locator("select")
        .nth(1)
        .locator('option[value="' + sub + '"]')
        .waitFor({ state: "attached" });
      assert.equal(
        await dialog.locator('a[href^="/subscriptions"]').count(),
        0,
      );
      await p.keyboard.press("Escape");
    }
    if (!nav) {
      await p.goto(site + "/subscriptions/" + sub);
      await p.getByRole("heading", { name: "无权访问此页面" }).waitFor();
      await p.goBack();
      await p.locator(".rt-share").first().waitFor();
      assert.equal(await links.count(), 0);
    }
    for (const id of [foreign, sub]) {
      await p.goto(site + "/routing?subscription=" + id);
      if (write && nav && id === sub) {
        await p
          .locator('.rt-alert a[href="/subscriptions/' + sub + '"]')
          .waitFor();
      } else {
        await p.getByRole("heading", { name: "无法预选该订阅" }).waitFor();
        assert.equal(
          await p
            .locator('.rt-title, a[href="/subscriptions/' + id + '"]')
            .count(),
          0,
        );
      }
    }
    assert.equal(writes, 0);
    await p.close();
    console.log("PASS scoped preview, binding and subscription deep links", {
      write,
      nav,
    });
  }
} finally {
  await browser.close();
}
