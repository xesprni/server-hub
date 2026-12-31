import assert from "node:assert/strict";
import {
  launch,
  open,
  call,
  button,
  host,
  admin,
  site,
  hub,
} from "./console-browser.mjs";

const browser = await launch();
const group = process.env.TEST_GROUP;
const close = async (p) => {
  await p.keyboard.press("Escape");
  await p.locator("dialog[open]").waitFor({ state: "hidden" });
};
async function prompt(p, fn, accept = false, type = "confirm") {
  const waiting = p.waitForEvent("dialog");
  const job = fn();
  const dialog = await waiting;
  assert.equal(dialog.type(), type);
  if (accept) await dialog.accept();
  else await dialog.dismiss();
  await job;
}
try {
  const p = await open(browser, admin, "/monitor");
  const dialog = p.getByRole("dialog");
  const seen = [];
  p.on("request", (r) => {
    if (r.url().startsWith(hub))
      seen.push([r.method(), new URL(r.url()).pathname]);
  });
  const usage = await call("/usage?host=" + host);
  await button(p, "汇总与保留周期").click();
  assert.equal(
    await dialog.locator('[name="window"]').inputValue(),
    String(usage.settings.window),
  );
  assert.equal(
    await dialog.locator('[name="retention"]').inputValue(),
    String(usage.settings.retention),
  );
  await close(p);
  await p.goto(site + "/hosts");
  await p.locator("select[aria-label=主机组]").selectOption(group);
  assert(await p.locator("tbody tr").count());
  for (const cell of await p.locator("tbody tr td:nth-child(2)").all())
    assert((await cell.innerText()).includes(group));
  await p.goto(site + "/hosts/" + host);
  await p.locator(".workbench-head button[aria-haspopup=dialog]").click();
  await button(dialog, "调整主机组").click();
  await dialog
    .locator("datalist option[value=" + group + "]")
    .waitFor({ state: "attached" });
  assert.equal(await dialog.locator("[name=group]").inputValue(), group);
  await close(p);
  for (const [key, title] of [
    ["nodes", "添加节点"],
    ["machines", "签发机器凭据"],
    ["subscriptions", "创建订阅"],
  ]) {
    await p.goto(site + "/" + key);
    await button(p, title).click();
    if (key === "subscriptions")
      await dialog
        .locator(".directory .checks")
        .getByText(group, { exact: false })
        .first()
        .waitFor();
    else
      await dialog
        .locator("datalist option[value=" + group + "]")
        .waitFor({ state: "attached" });
    await close(p);
  }
  await p.goto(site + "/release-policies");
  const first = (await call("/release-policies"))[0];
  await button(p, "编辑").first().click();
  for (const field of ["service", "environment", "mode", "strategy", "hosts"])
    assert.equal(
      await dialog.locator("[name=" + field + "]").inputValue(),
      String(first.settings[field]),
    );
  await close(p);
  await p.goto(site + "/roles");
  const row = p
    .locator(".record-table tbody tr")
    .filter({ hasText: "observer" })
    .first();
  await button(row, "编辑").click();
  assert.equal(await dialog.locator("[name=name]").inputValue(), "observer");
  assert(
    (await dialog.locator("[name=permissions]").inputValue()).includes(
      "monitor",
    ),
  );
  assert.equal(await dialog.locator('[title="routing/sources"]').count(), 0);
  await close(p);
  console.log(
    "PASS real group selections, settings, existing role & release policy values",
  );

  await p.goto(site + "/traffic?view=reports");
  await p.getByText("偏差异常", { exact: false }).first().waitFor();
  await p.getByText("无键上报", { exact: true }).first().waitFor();
  const reports = await call("/traffic/reports");
  assert.equal(await p.locator("tbody tr").count(), reports.length);
  await p.locator(".actions a").filter({ hasText: "下一页" }).click();
  await p.locator("tbody tr").first().waitFor();
  const before = new URL(p.url()).searchParams.get("before");
  assert.equal(before, String(reports.at(-1).id));
  assert(
    Number(await p.locator("tbody tr td").first().innerText()) < Number(before),
  );
  await p.goto(site + "/notifications?view=channels");
  await p.locator(".channels").waitFor();
  const expected = await call("/channels?host=" + host);
  assert.equal(await p.locator(".channels strong").count(), 4);
  assert.equal(
    await p.locator(".channels .configured").count(),
    Number(expected.inbox) + Number(expected.smtp_configured),
  );
  assert.equal(
    await p
      .locator(".channels")
      .getByText(/配置状态未知/)
      .count(),
    2,
  );
  await p.goto(site + "/monitor/" + host + "?preserve=1#kept");
  await button(p, "历史指标与小时汇总").click();
  await dialog.locator(".history-summary").waitFor();
  await dialog.locator("tbody tr").first().waitFor();
  const fields = dialog.locator(".history-query");
  const from =
    Date.parse((await fields.locator("[name=from]").inputValue()) + "Z") / 1000;
  const until =
    Date.parse((await fields.locator("[name=until]").inputValue()) + "Z") /
    1000;
  assert.equal(from % 3600, 0);
  assert.equal(until % 3600, 0);
  const summary = await call(
    "/metrics/summary?host=" +
      host +
      "&source=host&from=" +
      from +
      "&until=" +
      until,
  );
  assert.deepEqual(
    await dialog.locator(".history-summary dd").allTextContents(),
    [
      summary.missing + " / " + summary.hours,
      (summary.coverage * 100).toFixed(1) + "%",
      (summary.success * 100).toFixed(1) + "%",
      summary.bytes.toLocaleString(),
    ],
  );
  await fields.locator("[name=step]").selectOption("hourly");
  await fields.locator("[name=source]").fill("cu");
  const rows = p.waitForResponse(
    (r) =>
      r.url().startsWith(hub + "/metrics?") &&
      r.url().includes("source=cu") &&
      !r.url().includes("step="),
  );
  await button(dialog, "查询").click();
  assert((await rows).ok());
  await dialog.locator("tbody tr").first().waitFor();
  await close(p);
  await p.locator('nav a[href*="tab=billing"]').click();
  await button(p, "月流量设置").waitFor();
  assert.equal(new URL(p.url()).hash, "#kept");
  assert.equal(new URL(p.url()).searchParams.get("preserve"), "1");
  await p.reload();
  await button(p, "地区与续费").waitFor();
  await p.locator('nav a[href*="tab=deployments"]').click();
  await p.getByRole("heading", { name: "关联发布" }).waitFor();
  await p.locator('nav a[href*="tab=alerts"]').click();
  await button(p, "监控用量").waitFor();
  console.log(
    "PASS raw cursor & keyless clock skew, channel projection, recent and archive metrics, UTC summary, deep links",
  );
  await p.goto(site + "/alerts");
  await p.locator(".interactive").filter({ hasText: host }).first().click();
  const input = dialog.locator("[name=offline]");
  await input.fill("457");
  await prompt(p, () => p.keyboard.press("Escape"));
  assert.equal(await input.inputValue(), "457");
  const select = dialog.locator("select[aria-label=主机]");
  await prompt(p, () => select.selectOption({ index: 0 }));
  assert.equal(await select.inputValue(), host);
  await prompt(p, () => p.goBack().catch(() => {}), false, "beforeunload");
  assert.equal(await input.inputValue(), "457");
  await prompt(p, () => button(dialog, "关闭").click(), true);
  await dialog.waitFor({ state: "hidden" });
  await p.goto(site + "/monitor/" + host);
  await button(p, "告警规则").click();
  await input.fill("459");
  await prompt(p, () => p.keyboard.press("Escape"));
  assert.equal(await input.inputValue(), "459");
  await prompt(p, () => p.keyboard.press("Escape"), true);
  await dialog.waitFor({ state: "hidden" });
  assert(
    !seen.some(([method, path]) => path === "/alert-rules" && method === "PUT"),
  );
  for (const path of [
    "/host-groups",
    "/node-groups",
    "/traffic/reports",
    "/metrics",
    "/metrics/summary",
    "/channels",
  ])
    assert(
      seen.some(([m, k]) => k === path && m === "GET"),
      path,
    );
  console.log(
    "PASS dirty rules protect change, dismissal, history, host drawer and discard without write",
  );
} finally {
  await browser.close();
}
