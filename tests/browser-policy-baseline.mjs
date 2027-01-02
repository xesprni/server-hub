// Real HTTP reads and writes on disposable plans. The capability projection
// and malformed JSON cases explicitly use browser response fixtures.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { admin, site, call, button } from "./console-browser.mjs";
import { copy, multiSource } from "./policy-fixture.mjs";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const browser = await chromium.launch();
const errors = [];
let writes = 0;
const url = (id) => site + "/routing?plan=" + id;
const api = (id) => "/api/routing/plans/" + id + "/";
const read = async (id) => (await call(api(id) + "history")).draft;
const save = (p, rev = 0) =>
  call(api(p.id) + "draft", { ...p, draft_revision: rev }, admin, 200, "PATCH");
async function open(id, phone = false, before) {
  const p = await browser.newPage({
    locale: "zh-CN",
    hasTouch: phone,
    viewport: phone
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
  });
  p.setDefaultTimeout(9000);
  p.on("request", (r) => {
    if (r.method() === "PATCH" && r.url().endsWith("/draft")) writes++;
  });
  p.on("pageerror", () => errors.push("page"));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push("console");
  });
  p.on("response", (r) => {
    if (r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname]);
  });
  await p.addInitScript(() => localStorage.setItem("hub.language", "zh"));
  if (before) await before(p);
  await p.goto(url(id));
  await p.locator("input[name=key]").fill(admin);
  await p.locator(".gate .btn-primary").click();
  await p.locator(".st-editor").waitFor();
  return p;
}
const toggle = (p, name) =>
  p.getByRole("switch", { name: new RegExp("策略组 " + name + "，") });
const tab = (p, name) =>
  p.getByRole("button", { name: new RegExp(name) }).click();
async function press(p, el, touch = false) {
  await el.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await el.boundingBox();
  if (touch) await p.touchscreen.tap(x + width / 2, y + height / 2);
  else await p.mouse.click(x + width / 2, y + height / 2);
}
async function dirty() {
  const initial = await copy("mihomo"),
    id = initial.id;
  const p = await open(id),
    dialog = p.getByRole("dialog"),
    toast = p.locator(".policy-toast");
  await tab(p, "规则路由与冲突");
  const target = p
    .locator(".st-rule")
    .filter({ hasText: "category-ai" })
    .first()
    .getByLabel("目标策略组");
  await target.selectOption("DIRECT");
  await tab(p, "策略组编排");
  await p
    .locator(".policy-guard")
    .getByText(/请先保存草稿/)
    .waitFor();
  await p.locator(".policy-summary").getByText("AI", { exact: true }).click();
  for (const el of [
    toggle(p, "AI"),
    toggle(p, "广告拦截"),
    toggle(p, "Unbound"),
    button(p, "停用…"),
    button(p, "处理引用并停用…"),
  ]) {
    assert.equal(await el.getAttribute("aria-disabled"), "true");
    await press(p, el);
    assert.equal(await dialog.count(), 0);
  }
  await tab(p, "规则路由与冲突");
  assert.equal(await target.inputValue(), "DIRECT");
  assert.equal(writes, 0);
  assert.equal(await read(id), null);
  await button(p, "保存草稿").click();
  await p.getByText(/草稿已保存/).waitFor();
  const saved = await read(id);
  assert.equal(
    saved.body.spec.sources
      .flatMap((s) => s.items)
      .find(
        (b) => saved.body.spec.distribution.aliases[b.path] === "category-ai",
      ).target,
    "DIRECT",
  );
  await tab(p, "策略组编排");
  await toggle(p, "AI").click();
  await button(dialog, "应用到当前草稿并停用").click();
  await dialog.waitFor({ state: "detached" });
  await button(toast, "撤销").click();
  await toast.waitFor({ state: "detached" });
  assert.deepEqual((await read(id)).body.spec, saved.body.spec);
  await button(p, "方案设置").click();
  await dialog.getByLabel("方案名").fill("Uncommitted");
  await button(dialog, "完成").click();
  await dialog.waitFor({ state: "detached" });
  await press(p, toggle(p, "广告拦截"));
  await press(p, toggle(p, "Unbound"));
  assert.equal(writes, 3);
  assert.equal((await read(id)).body.name, initial.name);
  await button(p, "放弃未保存的编辑").click();
  await button(dialog, "取消").click();
  await p.getByText("未保存", { exact: true }).waitFor();
  await button(p, "放弃未保存的编辑").click();
  await button(dialog, "确认执行").click();
  await p.locator(".policy-guard").waitFor({ state: "detached" });
  await toggle(p, "广告拦截").click();
  await button(dialog, "改为 PASS 放行并保留策略组").click();
  await dialog.waitFor({ state: "detached" });
  await button(toast, "撤销").click();
  await toast.waitFor({ state: "detached" });
  assert.deepEqual((await read(id)).body, saved.body);
  assert.equal(writes, 5);
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    0,
  );
  console.log(
    "PASS dirty DIRECT and settings: five gated entries, zero implicit writes, saved baseline, explicit discard, PASS and undo",
  );
  await p.close();
}
async function legacy() {
  const item = await multiSource();
  const draft = await save(item);
  const view = await open(item.id);
  await toggle(view, "Archived").click();
  const d = view.getByRole("dialog");
  const picker = d.getByLabel("统一改投至");
  assert.equal(await picker.inputValue(), "");
  assert(await d.locator("footer .btn-primary").isDisabled());
  assert.deepEqual((await read(item.id)).body, draft.body);
  await picker.selectOption("Landing");
  await button(d, "逐条处理").click();
  assert.equal(
    await d.getByLabel("改投 RULE-SET telegram").inputValue(),
    "Landing",
  );
  await button(d, "应用到当前草稿并停用").click();
  await d.waitFor({ state: "detached" });
  const after = (await read(item.id)).body.spec;
  assert.deepEqual(after.sources[0], draft.body.spec.sources[0]);
  assert.deepEqual(after.sources[1].items[1], {
    ...draft.body.spec.sources[1].items[1],
    target: "Landing",
  });
  assert.equal(after.terminal, "Landing");
  await button(view, "撤销").click();
  await view.locator(".policy-toast").waitFor({ state: "detached" });
  assert.deepEqual((await read(item.id)).body, draft.body);
  await view.close();
  console.log(
    "PASS multi-source same-path historical target, blocked blank selection, real graph preflight, per-rule redirect and undo",
  );
}
async function touch() {
  const item = await copy("mihomo"),
    spec = item.spec;
  const profile = spec.distribution.profile;
  for (const g of spec.proxyGroups) {
    g.members = [{ kind: "builtin", value: "DIRECT" }];
    g.type = "select";
    g.probe = {};
    delete g.includeAll;
    g.disabled = g.id !== "Default";
  }
  spec.terminal = "Default";
  for (const r of [
    ...spec.rules,
    ...spec.additions,
    ...spec.sources.flatMap((x) => x.items),
    ...profile.guards,
    ...profile.exceptions,
    ...profile.before,
    ...profile.bypass,
    ...profile.after,
  ])
    if (!["DIRECT", "REJECT"].includes(r.target)) r.target = "Default";
  await save({ ...item, confirmDirect: true });
  const p = await open(item.id, true);
  const last = toggle(p, "默认代理"),
    n = writes;
  await press(p, last, true);
  await p
    .getByRole("tooltip")
    .filter({ hasText: /方案至少需保留/ })
    .first()
    .waitFor();
  assert.equal(await last.getAttribute("aria-checked"), "true");
  await p
    .getByRole("tooltip")
    .first()
    .waitFor({ state: "hidden", timeout: 4200 });
  assert.equal(await last.getAttribute("aria-disabled"), "true");
  assert.equal(n, writes);
  await p.close();
  console.log(
    "PASS touch activation explains last enabled group, self-dismisses, no PATCH",
  );
}
async function readonly() {
  const item = await copy("mihomo");
  const p = await open(item.id, false, async (page) => {
    await page.route("**/routing/sources", async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({ response, json: { ...data, write: false } });
    });
  });
  const n = writes;
  assert(await toggle(p, "AI").isDisabled());
  assert(await button(p, "停用…").isDisabled());
  assert(await button(p, "处理引用并停用…").isDisabled());
  await press(p, toggle(p, "Unbound"));
  assert.equal(n, writes);
  assert.equal(await read(item.id), null);
  await p.close();
  console.log(
    "PASS capability projection fixture: read-only group controls disabled and no writes",
  );
}
async function notices() {
  const seed = await copy("mihomo");
  const candidate = {
    name: "Legacy " + randomUUID().slice(0, 8),
    group: seed.group,
    spec: {
      mode: "manual",
      client: "mihomo",
      terminal: "Final",
      sources: [
        {
          id: seed.spec.sources[0].id,
          items: [{ path: "telegram", target: "DIRECT", enabled: true }],
        },
      ],
    },
  };
  const approval = await call("/routing/preview", {
    ...candidate,
    kind: "plan",
  });
  assert(approval.valid);
  const legacy = await call("/routing/plans", {
    ...candidate,
    versions: approval.versions,
  });
  const p = await open(legacy.id);
  await p.getByText(/映射转换为独立策略组/).waitFor();
  assert.equal(await read(legacy.id), null);
  await toggle(p, "AI").click();
  await p.locator(".policy-toast").waitFor();
  assert((await read(legacy.id)).body.spec.proxyGroups);
  await button(p, "撤销").click();
  await p.locator(".policy-toast").waitFor({ state: "detached" });
  assert.equal(await read(legacy.id), null);
  const oldDraft = await save({ ...legacy, name: legacy.name + " saved" });
  await p.reload();
  await toggle(p, "AI").click();
  await p.locator(".policy-toast").waitFor();
  const materialized = await read(legacy.id);
  await call(
    api(legacy.id) + "draft",
    {
      ...oldDraft.body,
      name: "Other",
      draft_revision: materialized.revision,
      draftUpdatedAt: materialized.updated_at,
    },
    admin,
    409,
    "PATCH",
  );
  await button(p, "撤销").click();
  await p.locator(".policy-toast").waitFor({ state: "detached" });
  assert.deepEqual((await read(legacy.id)).body, oldDraft.body);
  await p.goto(url(seed.id));
  await toggle(p, "AI").click();
  const d = p.getByRole("dialog");
  // The isolated fault is malformed JSON, with no server-side mutation.
  await p.route(
    "**/draft",
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "invalid",
      }),
    { times: 1 },
  );
  await button(d, "应用到当前草稿并停用").click();
  await d.locator("footer .policy-precheck-alert").waitFor();
  await p.keyboard.press("Escape");
  await d.waitFor({ state: "detached" });
  await p.locator(".studio > .is-bad").waitFor({ state: "detached" });
  assert.equal(await read(seed.id), null);
  await p.close();
  console.log(
    "PASS legacy materialization notice and undo, malformed response fixture cleared on dismiss",
  );
}
try {
  await dirty();
  await legacy();
  await touch();
  await readonly();
  await notices();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
