// Isolated loopback Hub with two valid custom-group plans visible to a writer.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  TEST_HUB: hub,
  CONSOLE_ORIGIN: site,
  TEST_ROUTING_WRITER: key,
} = process.env;
for (const url of [hub, site]) assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(key);
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const p = await browser.newPage({ viewport: { width: 984, height: 920 } });
  const plans = await p.request.get(hub + "/routing/plans", {
    headers: { Authorization: "Bearer " + key },
    maxRedirects: 0,
  });
  assert(plans.ok());
  const targets = (await plans.json()).filter(
    (x) =>
      x.enabled && x.spec.proxyGroups?.length && x.health?.state === "ready",
  );
  assert(targets.length >= 2, "two valid group plans required");
  const [to, from] = targets;
  let docs = 0,
    writes = 0;
  p.on("request", (r) => {
    if (r.resourceType() === "document") docs++;
    if (r.method() !== "GET" && /\/routing\/(plans|links)/.test(r.url()))
      writes++;
  });
  await p.route("**/*", (r) =>
    [hub, site].includes(new URL(r.request().url()).origin)
      ? r.continue()
      : r.abort(),
  );
  const button = (name) => p.getByRole("button", { name, exact: true }).first();
  const tile = (name) =>
    p
      .locator(".rt-tile")
      .filter({ has: p.getByText(name, { exact: true }) })
      .first();
  await p.goto(site + "/routing?plan=" + from.id + "&view=groups&tab=plans");
  await p.locator("[name=key]").fill(key);
  await button("登录").click();
  await tile(to.name).click();
  await p.locator(".pg-state .rt-pill.good").first().waitFor();
  const origin = p.url(),
    rename = button("重命名"),
    dialog = p.locator(".rt-leave");
  const snapshot = () =>
    p.evaluate(() => [
      performance.timeOrigin,
      history.length,
      history.state.routingIndex,
      document.title,
    ]);
  const before = await snapshot();
  await rename.click();
  const unique = "Trial " + randomUUID();
  await p.locator(".rt-dialog input").first().fill(unique);
  await button("确认").click();
  await p.locator(".rt-dirty").waitFor();
  await p.locator(".pg-state .rt-pill.good").first().waitFor();
  await rename.focus();
  const restored = async () => {
    await dialog.waitFor({ state: "detached" });
    await p.waitForURL(origin);
    assert.deepEqual(await snapshot(), before);
    assert.equal(await p.locator(".pg-body h2").innerText(), unique);
    assert(await rename.evaluate((b) => b === document.activeElement));
  };
  await button("外观与语言").click();
  await p.locator("[name=mode]").selectOption("dark");
  await p.keyboard.press("Escape");
  await p.locator("dialog[open]").waitFor({ state: "hidden" });
  assert.equal(await p.locator("html").getAttribute("data-theme"), "dark");
  assert.deepEqual(await snapshot(), before);
  const language = await p.evaluate(() => localStorage.getItem("hub.language"));
  for (const target of [p.locator(".brand-row a"), button("外观与语言")]) {
    await rename.focus();
    await target.click();
    if (await p.locator(".preferences").count())
      await p.locator("[name=language]").selectOption("en");
    await dialog.waitFor();
    await p.keyboard.press("Escape");
    await restored();
    assert.equal(
      await p.evaluate(() => localStorage.getItem("hub.language")),
      language,
    );
  }
  await tile(from.name).click();
  await button("继续编辑").click();
  await restored();
  for (const choice of ["Escape", "继续编辑", "forward"]) {
    await p.goBack();
    await dialog.waitFor();
    // The host can reload if popstate immediately bounces to the previous URL.
    assert.equal(new URL(p.url()).searchParams.get("plan"), String(from.id));
    assert(
      await button("继续编辑").evaluate((b) => b === document.activeElement),
    );
    if (choice === "Escape") await p.keyboard.press(choice);
    else if (choice === "forward") await p.goForward();
    else await button(choice).click();
    await restored();
  }
  await p.goBack();
  await button("放弃更改并切换").click();
  await p
    .locator(".rt-tile.is-current strong")
    .filter({ hasText: from.name })
    .waitFor();
  await p.goForward();
  await p.waitForFunction(
    (s) => document.querySelector(".pg-body h2")?.innerText === s,
    to.spec.proxyGroups[0].name,
  );
  assert.equal(await p.locator(".rt-dirty").count(), 0);
  assert.equal(docs, 1);
  assert.equal(writes, 0);
  assert.deepEqual(await snapshot(), before);
  console.log(
    "PASS native traversal, retained edits, focus, dismissal and single document",
  );
  if (process.env.TEST_EMPTY_WRITER) {
    const empty = await browser.newPage();
    let documents = 0;
    empty.on("request", (r) => {
      if (r.resourceType() === "document") documents++;
      if (r.method() !== "GET" && /\/routing\/(plans|links)/.test(r.url()))
        writes++;
    });
    await empty.goto(site + "/routing");
    await empty.locator("[name=key]").fill(process.env.TEST_EMPTY_WRITER);
    await empty.getByRole("button", { name: "登录" }).click();
    const add = empty.getByRole("button", { name: "新建方案" });
    const input = empty.locator(".rt-formline input").first();
    await add.click();
    await input.fill("Temporary plan");
    const url = empty.url();
    for (const choice of ["Escape", "forward", "继续编辑"]) {
      await empty.goBack();
      await empty.locator(".rt-leave").waitFor();
      if (choice === "Escape") await empty.keyboard.press(choice);
      else if (choice === "forward") await empty.goForward();
      else await empty.getByRole("button", { name: choice }).click();
      await empty.waitForURL(url);
      assert.equal(await input.inputValue(), "Temporary plan");
      assert(await input.evaluate((el) => el === document.activeElement));
    }
    await empty.goBack();
    await empty.getByRole("button", { name: "放弃更改并切换" }).click();
    await empty.waitForFunction(
      () => document.activeElement?.textContent?.trim() === "新建方案",
    );
    assert.equal(empty.url(), site + "/routing");
    await empty.goForward();
    assert.equal(await input.inputValue(), "");
    assert.equal(documents, 1);
    assert.equal(writes, 0);
    console.log("PASS empty list distinct from new draft, focus and discard");
  }
} finally {
  await browser.close();
}
