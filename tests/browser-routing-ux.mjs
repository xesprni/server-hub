// Run only with tests/routing_ux.py and a disposable local catalog.
// No screenshots, traces, link contents or QR bytes are persisted.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  admin,
  hub,
  site,
  launch,
  button,
  call,
  open,
} from "./console-browser.mjs";
assert(process.env.LAB_DB?.startsWith("hub-lab-layer-p1-"));
const code = "ux-" + randomUUID().slice(0, 8),
  name = "联测 " + code;
// Keep a candidate region outside the two explicitly selected nodes.
const extra = await call("/nodes", {
  name: code + "-SG",
  grp: "default",
  address: "192.0.2.88",
  port: 8443,
});
await call("/api/node-groups", {
  name: code + " 补充",
  slug: code + "-extra",
  member_ids: [extra.id],
});
const foreign = await call("/nodes", {
  name: code + "-CA",
  grp: code + "-roster",
  address: "192.0.2.162",
  port: 8443,
});
for (const [n, running] of [
  [extra, true],
  [foreign, false],
]) {
  await call("/api/server/report", {
    node_id: n.id,
    token: n.key,
    metrics: { hub_users: [], kernel_status: running },
  });
}
const foreignGroup = await call("/api/node-groups", {
  slug: code + "-cross",
  name: code + " distinct group",
  member_ids: [foreign.id],
});
const defaults = (await call("/routing/plans"))[0];
const cross = await call("/api/subscriptions", {
  display_name: code + " cross",
  delivery_mode: "routing",
  routing_plan_id: defaults.id,
  node_group_ids: [foreignGroup.id],
});
const b = await launch();
const errors = [];
function watch(p) {
  p.setDefaultTimeout(15000);
  p.on("pageerror", () => errors.push("pageerror"));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push("console");
  });
  p.on("request", (r) => {
    if (
      /^https?:/.test(r.url()) &&
      ![hub, site].includes(new URL(r.url()).origin)
    )
      errors.push("external");
  });
  p.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.status());
  });
}
try {
  const p = await open(b, admin, "/nodes");
  watch(p);
  const dialog = p.getByRole("dialog");
  const waitClose = () => dialog.waitFor({ state: "detached" });
  const btn = (label, base = p) => button(base, label).first();
  const rows = p.locator(".nx-table tbody tr");
  await rows.first().getByRole("checkbox").check();
  await rows.nth(1).getByRole("checkbox").check();
  await btn("新建并加入分组").click();
  await dialog.getByLabel("分组名称").fill(name);
  await dialog.getByLabel("分组标识").fill(code);
  await btn("保存分组", dialog).click();
  await waitClose();
  await p
    .getByRole("link", { name: /节点分组/ })
    .first()
    .click();
  const card = p.locator("article.nx-card").filter({ hasText: name });
  await card.waitFor();
  await btn("编辑", card).click();
  assert.equal(
    (await dialog.locator("input[type=color]").boundingBox()).width,
    36,
  );
  await btn("混合", dialog).click();
  await dialog.getByLabel("名称关键词").fill("JP");
  await btn("保存分组", dialog).click();
  await waitClose();
  await card.getByText("混合", { exact: true }).waitFor();
  const created = (await call("/api/node-groups")).items.find(
    (g) => g.slug === code,
  );
  assert(created.total_count >= 2);
  await p.goto(site + "/nodes");
  for (const action of ["从分组移出", "批量加入分组"]) {
    await rows.first().getByRole("checkbox").check();
    await p.getByLabel("目标分组").selectOption(String(created.id));
    const pre = await call("/api/node-groups/" + created.id);
    const posting = p.waitForRequest(
      (r) => r.url().endsWith("/members/batch") && r.method() === "POST",
    );
    await btn(action).click();
    assert.equal((await posting).postDataJSON().revision, pre.revision);
    await btn(action).waitFor({ state: "detached" });
    await p.waitForFunction(
      ([label, add]) =>
        document
          .querySelector(".nx-table tbody tr")
          ?.innerText.includes(label) === add,
      [name, action === "批量加入分组"],
    );
  }
  console.log("PASS node list selection, create, hybrid match, remove and add");
  await p.goto(site + "/subscriptions/" + cross.id);
  await btn("测试返回").click();
  await p.getByText(/HTTP 200.*1 个节点.*[1-9]\d* 条规则/).waitFor();
  const signed = await call(
    "/api/subscriptions/" +
      cross.id +
      "/delivery?mode=routing&format=yaml&reveal=true",
  );
  assert(signed.link.startsWith(hub + "/routing/download/"));
  const raw = await fetch(signed.link, { redirect: "error" });
  assert.equal(raw.status, 200);
  assert((await raw.text()).includes(code + "-CA"));
  console.log(
    "PASS authorized cross-business delivery, counters and signed download",
  );
  await p.goto(site + "/routing");
  await p.locator(".st-editor").waitFor();
  await btn("新建 / 复制").click();
  await dialog.getByLabel("新方案名称").fill(name);
  await btn("复制并打开", dialog).click();
  await p.waitForURL((url) => url.searchParams.has("plan"));
  const pid = Number(new URL(p.url()).searchParams.get("plan"));
  await p.locator(".st-editor").waitFor();
  await btn("+ " + name).click();
  await p.locator(".st-members").getByText(name, { exact: true }).waitFor();
  await btn("设为首选 " + name).click();
  await btn("地区标签").click();
  await btn("+ JP").click();
  await btn("嵌套策略组").click();
  await btn("显式节点与内置出口").click();
  await p
    .locator(".st-list")
    .getByText("日本节点", { exact: true })
    .first()
    .click();
  await btn("5 分钟").click();
  await p.getByRole("button", { name: /规则路由与冲突/ }).click();
  await p.getByLabel("域名或 IP").fill("api.anthropic.com");
  await p.getByRole("status").filter({ hasText: "Claude" }).waitFor();
  await p.getByLabel("域名或 IP").fill("192.168.1.1");
  await p.getByRole("status").filter({ hasText: "DIRECT" }).waitFor();
  for (const value of ["example.org", "api.example.org", "api.example.org"]) {
    await btn("添加自定义规则").click();
    if (value.startsWith("api."))
      await dialog.getByLabel("匹配类型").selectOption("DOMAIN");
    await dialog.getByLabel("匹配条件").fill(value);
    await btn("添加规则", dialog).click();
    await waitClose();
  }
  await btn("保留高优先项并禁用重复").click();
  await btn("一键将精细规则上移").click();
  await p.locator(".st-rule.warning").waitFor({ state: "detached" });
  await p.getByLabel("域名或 IP").fill("API.ExAmPlE.OrG");
  await p
    .getByRole("status")
    .filter({ hasText: /DOMAIN,api.example.org/i })
    .waitFor();
  await btn("保存草稿").click();
  await p.getByText(/草稿已保存/).waitFor();
  await p.reload();
  await btn("预览与发布").click();
  await p.locator(".st-publish pre").waitFor();
  assert((await p.locator(".st-publish pre").innerText()).includes("REDACTED"));
  await btn("应用生效").click();
  await btn("确认发布", dialog).click();
  await p.waitForURL((url) => url.searchParams.get("tab") === "publish");
  await btn("对比并回滚").click();
  await btn("确认回滚", dialog).click();
  await p.locator(".st-version").first().getByText(/v3/).waitFor();
  assert.equal(
    (await call("/routing/plans")).find((x) => x.id === pid).revision,
    3,
  );
  await p.goto(site + "/routing?plan=2&tab=publish");
  await p.locator(".st-publish pre").waitFor();
  assert(
    (await p.locator(".st-publish pre").innerText()).includes("[Proxy Group]"),
  );
  console.log(
    "PASS four source types, real domain and IP routes, shadow and duplicate fixes, draft reload, both formats, publication and rollback",
  );
  await p.goto(site + "/subscriptions");
  await btn("创建订阅").click();
  await dialog.locator("[name=display_name]").fill(name);
  await btn("下一步", dialog).click();
  await dialog
    .locator("label")
    .filter({ hasText: name })
    .getByRole("checkbox")
    .check();
  await btn("下一步", dialog).click();
  await btn("含智能分流", dialog).click();
  await dialog.getByText("策略组节点覆盖度检查").waitFor();
  await dialog.getByRole("button", { name: /一键补选/ }).click();
  await btn("下一步", dialog).click();
  await btn("1 TB", dialog).click();
  await btn("每 90 天", dialog).click();
  await btn("+ 90 天", dialog).click();
  await btn("确认创建", dialog).click();
  await waitClose();
  await p.getByRole("link", { name, exact: true }).click();
  await p.locator(".nx-workbench").waitFor();
  const detail = new URL(p.url()).pathname;
  const s = await call("/api" + detail);
  assert.equal(s.quota_bytes, 1e12);
  assert.equal(s.reset_period_days, 90);
  assert(s.nodes_readiness.length > 0 && s.node_group_ids.includes(created.id));
  await btn("测试返回").click();
  await p.getByText(/HTTP 200/).waitFor();
  await btn("脱敏配置预览").click();
  await dialog.locator("pre").waitFor();
  assert((await dialog.locator("pre").innerText()).includes("REDACTED"));
  await p.keyboard.press("Escape");
  await waitClose();
  await btn("仅节点").click();
  await p.getByLabel("客户端格式").selectOption("singbox");
  await btn("测试返回").click();
  await p.getByText(/HTTP 200/).waitFor();
  await btn("显示 30 秒").click();
  await btn("隐藏").click();
  await btn("二维码").click();
  await dialog.locator(".nx-qr svg").waitFor();
  await p.keyboard.press("Escape");
  await waitClose();
  await btn("重试同步").click();
  await p.getByText(/重新确认凭据/).waitFor();
  assert(await btn("已请求同步").isDisabled());
  await btn("重置节点凭据").click();
  assert(await btn("确认重置节点凭据", dialog).isDisabled());
  await p.keyboard.press("Escape");
  await waitClose();
  await btn("编辑订阅").click();
  await dialog.getByLabel("备注").fill("完整回归");
  for (let i = 0; i < 3; i++) await btn("下一步", dialog).click();
  await btn("保存订阅", dialog).click();
  await waitClose();
  await p.getByText("完整回归", { exact: true }).waitFor();
  await p.goto(site + "/nodes?tab=groups");
  await btn("删除", card).click();
  assert(await btn("迁移并删除", dialog).isDisabled());
  await dialog
    .getByLabel("替代分组", { exact: true })
    .selectOption({ index: 1 });
  await btn("迁移并删除", dialog).click();
  await waitClose();
  assert(!(await call("/api" + detail)).node_group_ids.includes(created.id));
  console.log(
    "PASS shared create/edit wizard, coverage repair, quota, modes, masked preview, local QR, resync and delete protection",
  );
  // A real reviewed Shadowrocket conversion yields limited delivery without
  // any HTTP throttle. Do not treat this state as an upstream sync failure.
  const native = (await call("/routing/sources")).items.find(
    (x) => x.origin.adapter === "v2fly",
  );
  const limited = {
    name: code + " reviewed",
    group: defaults.group,
    spec: {
      client: "shadowrocket",
      mode: "manual",
      terminal: "Final",
      sources: [
        {
          id: native.id,
          items: [
            {
              path: "category-number-verification-cn",
              target: "DIRECT",
              enabled: true,
            },
          ],
        },
      ],
    },
  };
  const checkLimited = () =>
    call("/routing/preview", { ...limited, kind: "plan" });
  const undecided = await checkLimited();
  assert.equal(undecided.adaptations.pending.length, 1);
  limited.spec.conversions = {
    [undecided.adaptations.pending[0].id]: "DOMAIN,nisunit.10010.com",
  };
  limited.spec.accepted = (await checkLimited()).reviewProof;
  const approved = await checkLimited();
  assert.equal(approved.health.state, "limited");
  const reviewed = await call("/routing/plans", {
    ...limited,
    versions: approved.versions,
  });
  await p.goto(site + "/routing?tab=rules&plan=" + reviewed.id);
  await p.getByLabel("域名或 IP").fill("NISUNIT.10010.COM");
  await p.getByText(/受限模式.*限流/).waitFor();
  await p.getByRole("status").filter({ hasText: "DIRECT" }).waitFor();
  assert.equal(await p.getByText("请先检查方案与上游同步状态").count(), 0);
  console.log(
    "PASS approved limited plan still simulates, with accurate restriction and throttle guidance",
  );
  for (const theme of ["light", "dark"]) {
    const view = await open(b, admin, "/nodes", 1440, theme);
    watch(view);
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ]) {
      await view.setViewportSize({ width, height });
      for (const [page, sel] of [
        ["/nodes", ".nx-table"],
        ["/nodes?tab=groups", ".nx-card"],
        ["/subscriptions", ".nx-table"],
        [detail, ".nx-workbench"],
        ["/routing", ".st-editor"],
        ["/routing?tab=rules", ".st-rule"],
        ["/routing?tab=publish", ".st-publish pre"],
        ["/routing/sources", ".rt-strip"],
      ]) {
        await view.goto(site + page);
        await view.locator(sel).first().waitFor();
        if (page === "/nodes") {
          const state = async (s, label) =>
            view
              .locator(".nx-table tbody tr")
              .filter({ hasText: code + s })
              .getByText(label)
              .evaluate((n) => getComputedStyle(n).color);
          assert.notEqual(
            await state("-SG", "在线"),
            await state("-CA", "同步中"),
          );
        }
        if (page === "/nodes?tab=groups") {
          await btn("编辑", view.locator(".nx-card").first()).click();
          const color = view.getByRole("dialog").locator("input[type=color]");
          await color.waitFor();
          assert.equal((await color.boundingBox()).width, 36);
          await view.keyboard.press("Escape");
          await view.getByRole("dialog").waitFor({ state: "detached" });
        }
        if (page === "/routing/sources" && width === 1440) {
          const row = view
            .locator(".rt-strip")
            .filter({ hasText: "accelerated-domains.china.conf" })
            .first();
          const left = await row
            .locator(".rt-bar > .rt-stack-sm")
            .first()
            .boundingBox();
          const right = await row
            .locator(".rt-bar > .rt-actions")
            .first()
            .boundingBox();
          assert(
            left.x + left.width <= right.x + 1 &&
              right.y < left.y + left.height &&
              left.y < right.y + right.height,
          );
        }
        const shape = await view.evaluate(async () => {
          await document.fonts.ready;
          const rail = document.querySelector(".rail-scroll"),
            links = [...rail.querySelectorAll("nav a")],
            bounds = rail.getBoundingClientRect();
          return [
            document.documentElement.dataset.theme,
            document.documentElement.scrollWidth - innerWidth,
            rail.querySelectorAll("nav").length,
            links.length,
            rail.scrollHeight - rail.clientHeight,
            links.every(
              (l) =>
                l.getBoundingClientRect().top >= bounds.top - 1 &&
                l.getBoundingClientRect().bottom <= bounds.bottom + 1,
            ),
            [...document.querySelectorAll(".workspace *")].some(
              (el) =>
                el.getBoundingClientRect().width > 0 &&
                el.getBoundingClientRect().right > innerWidth + 1,
            ),
          ];
        });
        assert.deepEqual(shape.slice(0, 4), [theme, 0, 5, 14]);
        assert.equal(shape[6], false, page);
        if (width === 1440) assert.deepEqual(shape.slice(4, 6), [0, true]);
      }
      console.log("PASS eight views", theme, width, height);
    }
    await view.close();
  }
  assert.deepEqual(errors, []);
  console.log("PASS zero page, console, network or external failures");
} finally {
  await b.close();
}
