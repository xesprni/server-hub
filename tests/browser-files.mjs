import { createRequire } from "node:module";
import { randomUUID, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const api = process.env.TEST_HUB || "http://127.0.0.1:19818",
  root = process.env.CONSOLE_ORIGIN;
assert(
  api.startsWith("http://127.0.0.1:") && root.startsWith("http://127.0.0.1:"),
);
const host = "browser" + randomUUID().slice(0, 10);
const work = mkdtempSync(resolve(".local/lab/browser-"));
console.log(work);
const call = async (path, data, method = data ? "POST" : "GET") => {
  const r = await fetch(api + path, {
    method,
    headers: {
      Authorization: "Bearer " + process.env.BOOTSTRAP_KEY,
      "Content-Type": "application/json",
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  assert.equal(r.status, 200, path);
  return r.json();
};
const { enrollment } = await call("/enrollments", { host, group: host });
const state = work + "/state",
  files = work + "/files";
mkdirSync(state, { mode: 0o700 });
mkdirSync(files);
writeFileSync(
  work + "/policy.json",
  JSON.stringify({
    hub: api,
    state,
    pollMs: 100,
    caps: ["discover", "read", "write"],
    services: {
      web: { name: "web", runtime: "local", files, allowed: ["demo.bin"] },
    },
  }),
);
const agent = spawn("target/debug/agent", [work + "/policy.json"], {
  env: { PATH: process.env.PATH, ENROLLMENT: enrollment },
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (let i = 0; i < 50 && !(await call("/hosts/" + host)).registered; i++)
    await sleep(100);
  const t = await call("/hosts/" + host + "/tasks", { op: "discover" });
  for (let i = 0; i < 50 && (await call(t.url)).state !== "success"; i++)
    await sleep(100);
  const { fingerprint } = await call("/instances/web/adoption-preview", {
    host,
  });
  await call("/instances/web/adoptions", { host, fingerprint, adopted: true });
  const p = await browser.newPage();
  p.setDefaultTimeout(12000);
  await p.goto(root + "/hosts/" + host);
  await p.locator("input[type=password]").fill(process.env.BOOTSTRAP_KEY);
  await p.getByRole("button", { name: "登录" }).click();
  await p.getByLabel("服务", { exact: true }).selectOption("web");
  await p.getByPlaceholder("文件名").fill("demo.bin");
  const buffer = randomBytes(420123);
  await p.locator("input[type=file]").setInputFiles({
    name: "demo.bin",
    mimeType: "application/octet-stream",
    buffer,
  });
  await p.getByRole("button", { name: "上传", exact: true }).click();
  await p.getByRole("button", { name: "关闭", exact: true }).click();
  assert.deepEqual(readFileSync(files + "/demo.bin"), buffer);
  const received = p.waitForEvent("download");
  await p.getByRole("button", { name: "下载", exact: true }).click();
  const file = await received;
  assert.deepEqual(readFileSync(await file.path()), buffer);
  // Re-select a larger file, wait until its first chunk is queued and cancel in flight.
  await p.locator("input[type=file]").setInputFiles({
    name: "demo.bin",
    mimeType: "application/octet-stream",
    buffer: randomBytes(5 * 1024 * 1024),
  });
  const staged = p.waitForRequest(
    (r) => r.method() === "PUT" && r.url().includes("/parts/"),
  );
  const cancelled = p.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/cancel"),
  );
  await p.getByRole("button", { name: "上传", exact: true }).click();
  await staged;
  await p.getByRole("button", { name: "取消上传" }).click();
  assert.equal((await cancelled).status(), 200);
  await p.getByText("上传已取消", { exact: true }).waitFor();
  assert.deepEqual(readFileSync(files + "/demo.bin"), buffer);
  console.log("PASS browser cancelled after first PUT, prior file unchanged");
  let cancelPath;
  await p.route("**/transfers/*/cancel", async (route) => {
    cancelPath = new URL(route.request().url()).pathname;
    await route.abort("failed");
  });
  await p
    .locator("input[type=file]")
    .setInputFiles({
      name: "retry.bin",
      mimeType: "application/octet-stream",
      buffer: randomBytes(3 * 1024 * 1024),
    });
  const retry = p.waitForRequest(
    (r) => r.method() === "PUT" && r.url().includes("/parts/"),
  );
  await p.getByRole("button", { name: "上传", exact: true }).click();
  await retry;
  await p.getByRole("button", { name: "取消上传" }).click();
  await p
    .getByText("取消未确认，请刷新检查传输状态", { exact: true })
    .waitFor();
  assert.equal(await p.getByText("上传已取消", { exact: true }).count(), 0);
  assert(cancelPath);
  await call(cancelPath, {});
  console.log("PASS interrupted cancel clearly remains unconfirmed");
  await call("/roles", {
    name: host,
    groups: [host],
    permissions: ["hosts", "traffic"],
    menus: ["traffic"],
  });
  const user = await call("/grants", { name: host, role: host });
  const other = await browser.newPage();
  await other.goto(root);
  await other.locator("input").fill(user.key);
  await other.locator("button").click();
  await other.locator("nav a").first().waitFor();
  assert.deepEqual(await other.locator("nav a").allTextContents(), ["流量"]);
  console.log("PASS browser 420123-byte round trip and restricted menu");
} finally {
  agent.kill();
  await browser.close();
}
