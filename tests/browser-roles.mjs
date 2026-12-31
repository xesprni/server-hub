import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  TEST_HUB: hub = "http://127.0.0.1:19818",
  CONSOLE_ORIGIN: site,
  BOOTSTRAP_KEY: key,
} = process.env;
for (const url of [hub, site]) assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(url));
const id = "ui" + randomUUID();
async function post(path, data, secret = key) {
  const r = await fetch(hub + path, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + secret,
      "Content-Type": "application/json",
    },
    redirect: "error",
    body: JSON.stringify(data),
  });
  assert.equal(r.status, 200, path);
  return r.json();
}
const ticket = await post("/enrollments", { host: id, group: id });
await post(
  "/agent/register",
  {
    os: "linux",
    arch: "aarch64",
    version: "test",
    protocol: 1,
    caps: ["monitor"],
  },
  ticket.enrollment,
);
await post("/roles", { name: id, permissions: ["monitor"], groups: [id] });
const viewer = await post("/grants", { name: id, role: id });
const browser = await chromium.launch({ channel: "chrome", headless: true });
async function page(path, token) {
  const p = await browser.newPage();
  p.setDefaultTimeout(7000);
  await p.goto(site + path);
  await p.locator("input[type=password]").fill(token);
  await p.getByRole("button", { name: "登录" }).click();
  return p;
}
try {
  const p = await page("/monitor", viewer.key);
  await p
    .locator('a[href="/monitor/' + id + '"]')
    .filter({ hasText: id })
    .click();
  await p
    .getByRole("button", { name: "放大CPU 使用率", exact: true })
    .waitFor();
  assert.equal(await p.getByText("告警规则", { exact: true }).count(), 0);
  assert.equal(await p.locator("[role=alert]").count(), 0);
  const a = await page("/machines", key);
  await a.getByRole("button", { name: "签发机器凭据" }).click();
  const dialog = a.getByRole("dialog");
  await dialog.locator("input[name=grp]").fill(id);
  const response = a.waitForResponse(
    (r) => r.url() === hub + "/machines" && r.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "签发机器凭据" }).click();
  const machine = await (await response).json();
  await dialog.getByText("请保存凭据").first().waitFor();
  assert.equal(
    await dialog.locator("strong").textContent(),
    String(machine.id),
  );
  assert((await dialog.innerText()).includes(machine.key));
  await a.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert(!(await a.locator("body").innerText()).includes(machine.key));
  console.log(
    "PASS monitor-only list/detail and hidden controls, machine id + one-time key displayed, Escape cleared dialog",
  );
} finally {
  await browser.close();
}
