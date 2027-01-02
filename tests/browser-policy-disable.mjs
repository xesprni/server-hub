// Requires a disposable, synchronized routing lab with synthetic nodes.
// Each matrix cell works on a fresh copy. Never record sessions or config text.
import assert from "node:assert/strict";
import { copy, child } from "./policy-fixture.mjs";
import { createRequire } from "node:module";
import { admin, hub, site, call } from "./console-browser.mjs";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
assert(process.env.LAB_DB?.startsWith("hub-lab-layer-p1-") && admin);
const browser = await chromium.launch();
const button = (scope, name) =>
  scope.getByRole("button", { name, exact: true });
async function exercise(client, mode, width, accent) {
  const mi = client === "mihomo";
  const { id, spec } = await copy(client);
  const base = "/api/routing/plans/" + id + "/";
  const read = async () => (await call(base + "history")).draft;
  const page = await browser.newPage({
    viewport: { width, height: width === 390 ? 844 : 900 },
    locale: "zh-CN",
    reducedMotion: mode === "light" ? "reduce" : "no-preference",
    hasTouch: width === 390,
  });
  page.setDefaultTimeout(9500);
  const errors = [];
  let patches = 0,
    overflow = 0;
  page.on("pageerror", () => errors.push("pageerror"));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push("console");
  });
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.status());
  });
  page.on("request", (r) => {
    if (
      /^https?:/.test(r.url()) &&
      ![site, hub].includes(new URL(r.url()).origin)
    )
      errors.push("external");
    if (r.method() === "PATCH" && r.url().endsWith("/draft")) patches++;
  });
  const layout = async () => {
    const metrics = await page.evaluate(async () => {
      await document.fonts.ready;
      const rail = document.querySelector(".rail-scroll");
      return [
        document.documentElement.dataset.theme,
        document.documentElement.dataset.accent,
        rail.querySelectorAll("nav").length,
        rail.querySelectorAll(".nav-item").length,
        rail.scrollHeight - rail.clientHeight,
        document.documentElement.scrollWidth - innerWidth,
        ...Array.from(
          document.querySelectorAll(
            ".policy-disable-drawer,.policy-disable-drawer .nx-body",
          ),
          (e) => e.scrollWidth - e.clientWidth,
        ),
      ];
    });
    assert.deepEqual(metrics.slice(0, 4), [mode, accent, 5, 14]);
    if (width === 1440) assert.equal(metrics[4], 0);
    overflow = Math.max(overflow, ...metrics.slice(5));
    assert.equal(overflow, 0);
  };
  const dialog = page.getByRole("dialog"),
    toast = page.locator(".policy-toast");
  const closed = () => dialog.waitFor({ state: "detached" });
  const toggle = (name) =>
    page.getByRole("switch", { name: new RegExp("策略组 " + name + "，") });
  const submit = button(dialog, "应用到当前草稿并停用");
  const choose = (label, value) =>
    dialog.getByLabel(label, { exact: true }).selectOption(value);
  const undo = async (clean = false) => {
    await button(toast, "撤销").click();
    await toast.waitFor({ state: "detached" });
    const draft = await read();
    if (!clean) {
      assert.deepEqual(draft.body.spec, spec);
      return;
    }
    assert(!draft);
    await page
      .getByText(/已生效/)
      .first()
      .waitFor();
  };
  await page.addInitScript(
    ([mode, accent]) => {
      localStorage.setItem("hub.language", "zh");
      localStorage.setItem("hub.mode", mode);
      localStorage.setItem("hub.theme", accent);
    },
    [mode, accent],
  );
  await page.goto(site + "/routing?plan=" + id);
  await page.locator("input[name=key]").fill(admin);
  await page.locator(".gate .btn-primary").click();
  await page.locator(".st-editor").waitFor();
  await page.getByText("校验通过", { exact: true }).waitFor();
  await layout();
  const switches = await page
    .locator(".policy-switch")
    .evaluateAll((items) =>
      items.map((e) => [
        e.disabled,
        getComputedStyle(e).opacity,
        getComputedStyle(e.querySelector(".policy-track")).opacity,
      ]),
    );
  assert.equal(switches.length, spec.proxyGroups.length);
  assert(
    switches.every(
      ([disabled, opacity, track]) =>
        !disabled && opacity === "1" && track === "1",
    ),
  );
  assert.equal(
    await toggle("AI")
      .locator(".policy-switch-thumb")
      .evaluate((el) => getComputedStyle(el, "::before").width),
    "4px",
  );
  await toggle("Unbound").click();
  await toast.waitFor();
  await toggle("Unbound")
    .getAttribute("aria-checked")
    .then((v) => assert.equal(v, "false"));
  await undo(true);
  await toggle("Unbound").click();
  await toast.waitFor();
  await toggle("Unbound").click();
  await toast.getByText(/已重新启用/).waitFor();
  assert.deepEqual((await read()).body.spec, spec);
  if (mi) {
    await toggle("广告拦截").click();
    await button(dialog, "改为 PASS 放行并保留策略组").click();
    await closed();
    await toast.waitFor();
    const pass = structuredClone(spec);
    pass.proxyGroups.find((x) => x.id === "AdChoice").members.reverse();
    assert.deepEqual((await read()).body.spec, pass);
    await toggle("广告拦截").click();
    await dialog.getByText(/已处于 PASS/).waitFor();
    await page.keyboard.press("Escape");
    await closed();
    await undo();
  }
  await toggle("兜底").click();
  await layout();
  assert(await submit.isDisabled());
  await choose("替代最终出口", "DIRECT");
  assert(await submit.isDisabled());
  await dialog.getByRole("checkbox").check();
  await submit.click();
  await closed();
  const routed = (await read()).body.spec;
  assert.equal(routed.terminal, "DIRECT");
  assert.equal(
    routed.sources
      .flatMap((s) => s.items)
      .find((i) => i.path === routed.policy.order.at(-1)).target,
    "DIRECT",
  );
  await undo();
  await toggle("AI").click();
  await dialog.waitFor();
  assert.equal(await dialog.locator(".policy-disable-banner").count(), 0);
  assert.equal(
    await dialog.locator(".hub-drawer").evaluate((el) => el.offsetWidth),
    Math.min(560, width),
  );
  await layout();
  if (process.env.POLICY_EVIDENCE) {
    await dialog.locator(".btn-primary:enabled").waitFor();
    await page.screenshot({
      path:
        process.env.POLICY_EVIDENCE +
        "/" +
        [client, mode, width].join("-") +
        ".png",
      mask: [page.locator(".nav-footer")],
      maskColor: "gray",
    });
  }
  await button(dialog, "从父组中剔除").click();
  await dialog
    .locator("article")
    .getByText(/禁止空组/)
    .waitFor();
  await dialog
    .locator("article")
    .getByText(/REJECT 成为/)
    .waitFor();
  assert(await submit.isDisabled());
  await button(dialog, "替换为替代组（推荐 · 自动去重）").click();
  await choose("统一替换为", "OpenAI");
  await dialog
    .locator("article")
    .getByText(/循环引用/)
    .first()
    .waitFor();
  assert(await submit.isDisabled());
  await choose("统一替换为", "Chain7");
  await dialog
    .locator("article")
    .getByText(/超过 8 层/)
    .first()
    .waitFor();
  assert(await submit.isDisabled());
  await choose("统一替换为", "Chain6");
  await dialog.locator(".btn-primary:enabled").waitFor();
  await page.keyboard.press("Escape");
  await closed();
  assert(await toggle("AI").evaluate((e) => document.activeElement === e));
  assert.deepEqual((await read()).body.spec, spec);
  await page
    .locator(".policy-summary")
    .getByText("AI", { exact: true })
    .first()
    .click();
  await button(page, "展开明细").click();
  await page
    .locator(".policy-incoming")
    .getByText(/cursorvm.com/)
    .click();
  assert.equal(await page.getByLabel("筛选目标策略组").inputValue(), "AI");
  await page.getByText("DOMAIN-SUFFIX cursorvm.com", { exact: true }).waitFor();
  await page.getByRole("button", { name: /策略组编排/ }).click();
  await page
    .locator(".policy-summary")
    .getByText("AI", { exact: true })
    .first()
    .click();
  await button(page, "处理引用并停用…").click();
  await dialog.getByText("已停用规则 · 历史目标", { exact: true }).waitFor();
  await choose("统一改投至", "DIRECT");
  assert(await submit.isDisabled());
  await dialog.getByRole("checkbox").check();
  await choose("统一改投至", "Default");
  await button(dialog, "逐条处理").click();
  assert.equal(await button(dialog, "移除").count(), 2);
  const optional = dialog
    .locator(".policy-ref")
    .filter({ hasText: "optional.invalid" });
  await button(optional, "移除").click();
  await choose("单独覆盖 Single", "Google");
  await layout();
  const before = patches;
  await submit.click();
  await closed();
  await toast.waitFor();
  assert.equal(patches, before + 1);
  const after = (await read()).body.spec;
  assert.equal(after.proxyGroups.find((g) => g.id === "AI").disabled, true);
  assert.deepEqual(after.proxyGroups.find((g) => g.id === "Single").members, [
    child("Google"),
  ]);
  assert.equal(
    after.proxyGroups
      .find((g) => g.id === "OpenAI")
      .members.filter((m) => m.groupId === "Default").length,
    1,
  );
  assert.equal(after.rules.find((r) => r.id === "historical").enabled, false);
  assert.equal(
    after.rules.find((r) => r.id === "historical").target,
    "Default",
  );
  assert(!after.additions.some((r) => r.id === "optional"));
  assert.equal((await call(base + "history")).versions[0].revision, 1);
  await button(toast, "查看语义差异").click();
  const compare = page.locator(".st-publish");
  await compare
    .getByText(/启用中 → 已停用/)
    .first()
    .waitFor();
  await compare
    .locator(".nx-flow")
    .filter({ hasText: "AI → 默认代理" })
    .first()
    .waitFor();
  const rendered = await compare.locator("pre").innerText();
  assert(rendered.includes(mi ? "proxy-groups:" : "[Proxy Group]"));
  assert(rendered.includes("DOMAIN-SUFFIX,cursorvm.com,默认代理"));
  await layout();
  await page.getByRole("button", { name: /规则路由与冲突/ }).click();
  await page.getByLabel("域名或 IP").fill("test.cursorvm.com");
  await page
    .locator(".st-search + [role=status]")
    .getByText(/默认代理/)
    .first()
    .waitFor();
  await layout();
  await page.getByRole("button", { name: /对比与发布历史/ }).click();
  await button(page, "应用生效").click();
  await button(dialog, "确认发布").click();
  await page.waitForURL((url) => url.searchParams.get("tab") === "publish");
  await page.locator(".st-version").first().getByText("v2 ·").waitFor();
  assert(!(await read()));
  assert.deepEqual(
    (await call("/routing/plans")).find((p) => p.id === id).spec,
    after,
  );
  await button(page, "对比并回滚").click();
  await button(dialog, "确认回滚").click();
  await page.locator(".st-version").first().getByText("v3 ·").waitFor();
  assert.deepEqual(
    (await call("/routing/plans")).find((p) => p.id === id).spec,
    spec,
  );
  await layout();
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    client,
    mode,
    accent,
    width,
    "rules, parents, final, undo, simulation, publish, rollback; writes",
    patches,
    "errors",
    errors.length,
    "overflow",
    overflow,
  );
  await page.close();
}
try {
  for (const client of ["mihomo", "shadowrocket"])
    for (const [mode, accent] of [
      ["light", "cobalt"],
      ["dark", "alpine"],
    ])
      for (const width of [1440, 390])
        await exercise(client, mode, width, accent);
} finally {
  await browser.close();
}
