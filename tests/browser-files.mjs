import { createRequire } from "node:module";
import { createHash, randomUUID, randomBytes } from "node:crypto";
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
writeFileSync(files + "/note.txt", "private example");
writeFileSync(
  work + "/policy.json",
  JSON.stringify({
    hub: api,
    state,
    pollMs: 100,
    caps: ["discover", "read", "write"],
    services: {
      web: {
        name: "web",
        runtime: "local",
        files,
        allowed: ["demo.bin", "note.txt"],
      },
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
  const editor = p.locator("textarea").last(),
    service = p.getByLabel("服务", { exact: true }),
    path = p.getByPlaceholder("文件名");
  const action = (name) => p.getByRole("button", { name, exact: true });
  const confirmDiscard = async (accept, fn) => {
    const prompt = p.waitForEvent("dialog");
    const click = fn();
    const box = await prompt;
    assert.equal(box.type(), "confirm");
    if (accept) await box.accept();
    else await box.dismiss();
    await click;
  };
  await path.fill("note.txt");
  await action("在线编辑").click();
  await editor.fill("z".repeat(262145));
  await confirmDiscard(false, () => p.keyboard.press("Escape"));
  assert.equal((await editor.inputValue()).length, 262145);
  await confirmDiscard(true, () => action("关闭").click());
  await p.getByRole("dialog").waitFor({ state: "hidden" });
  await path.fill("");
  await p.getByRole("button", { name: "目录", exact: true }).click();
  await p.getByRole("button", { name: "note.txt" }).waitFor();
  await service.selectOption("");
  assert.equal(await p.getByRole("button", { name: "note.txt" }).count(), 0);
  assert.equal(await editor.count(), 0);
  await service.selectOption("web");
  await path.fill("note.txt");
  await action("在线编辑").click();
  assert.equal(await editor.inputValue(), "");
  await action("关闭").click();
  await p.getByRole("dialog").waitFor({ state: "hidden" });
  await path.fill("note.txt");
  await action("在线编辑").click();
  await editor.fill("z".repeat(262145));
  await confirmDiscard(true, () => action("重新读取").click());
  await p.waitForFunction(() =>
    [...document.querySelectorAll("textarea")].some(
      (t) => t.value === "private example",
    ),
  );
  await editor.fill("local edit");
  const dismissed = p.waitForEvent("dialog");
  const leaving = p.goto(root + "/hosts").catch(() => {});
  const prompt = await dismissed;
  assert.equal(prompt.type(), "beforeunload");
  await prompt.dismiss();
  await leaving;
  assert.equal(await editor.inputValue(), "local edit");
  writeFileSync(files + "/note.txt", "remote edit");
  await action("保存").click();
  await p.getByRole("dialog").getByRole("alert").waitFor();
  assert.equal(readFileSync(files + "/note.txt", "utf8"), "remote edit");
  assert.equal(await editor.inputValue(), "local edit");
  await confirmDiscard(true, () => action("重新读取").click());
  await p.waitForFunction(
    () =>
      document.querySelector(".file-panel textarea")?.value === "remote edit",
  );
  await editor.fill("merged edit");
  await action("保存").click();
  await p
    .locator(".file-panel [role=status]")
    .filter({ hasText: "已保存" })
    .waitFor();
  assert.equal(readFileSync(files + "/note.txt", "utf8"), "merged edit");
  await action("关闭").click();
  await p.getByRole("dialog").waitFor({ state: "hidden" });
  console.log(
    "PASS version conflict keeps remote and draft; confirmed reload and save",
  );
  await service.selectOption("");
  assert.equal(await path.inputValue(), "");
  assert.equal(await editor.count(), 0);
  await service.selectOption("web");
  await path.fill("note.txt");
  await action("在线编辑").click();
  assert.equal(await editor.inputValue(), "");
  await action("关闭").click();
  await p.getByRole("dialog").waitFor({ state: "hidden" });
  console.log(
    "PASS service change clears path, listing and editor. Large local draft does not prevent list or read",
  );
  await path.fill("demo.bin");
  await action("分片上传").click();
  const buffer = randomBytes(420123);
  await p.locator("input[type=file]").setInputFiles({
    name: "demo.bin",
    mimeType: "application/octet-stream",
    buffer,
  });
  let created = 0;
  p.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/transfers")) created++;
  });
  await p.evaluate(() => {
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () {
      Blob.prototype.arrayBuffer = read;
      await new Promise((done) => (window.releaseHash = done));
      return read.call(this);
    };
  });
  const upload = p.getByRole("button", { name: "上传", exact: true });
  const cancel = p.getByRole("button", { name: "取消上传" });
  await upload.click();
  await p.waitForFunction(() => !!window.releaseHash);
  await cancel.click();
  await p.evaluate(() => window.releaseHash());
  await p.getByText("上传已取消", { exact: true }).waitFor();
  assert.equal(created, 0);
  console.log("PASS cancel during checksum creates zero transfers");
  const made = p.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/transfers"),
  );
  await upload.click();
  const { transfer } = await (await made).json();
  await p.getByText("上传已核验", { exact: true }).waitFor();
  assert.deepEqual(readFileSync(files + "/demo.bin"), buffer);
  const hash = createHash("sha256").update(buffer).digest("hex");
  const memo =
    "upload:" + JSON.stringify([host, "web", "demo.bin", hash, hash]);
  await p.evaluate(([k, v]) => sessionStorage.setItem(k, v), [memo, transfer]);
  let release, arrived;
  const hold = new Promise((resolve) => (release = resolve)),
    ready = new Promise((resolve) => (arrived = resolve));
  await p.route(
    "**/transfers/" + transfer,
    async (route) => {
      const response = await route.fetch();
      arrived();
      await hold;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await upload.click();
  await ready;
  await cancel.click();
  release();
  await p.getByText("上传已取消", { exact: true }).waitFor();
  assert.equal(created, 1);
  console.log("PASS cancelled completed resume does not report success");
  const received = p.waitForEvent("download");
  await p
    .getByRole("dialog")
    .getByRole("button", { name: "下载", exact: true })
    .click();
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
  await p.locator("input[type=file]").setInputFiles({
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
  await other.getByRole("button", { name: "登录", exact: true }).click();
  await other.locator("nav a").first().waitFor();
  assert.deepEqual(await other.locator(".nav-rail nav a").allTextContents(), [
    "费用与流量",
  ]);
  assert.deepEqual(await other.locator(".context-tabs a").allTextContents(), [
    "订阅流量汇总",
    "原始报告明细",
  ]);
  assert.equal(await other.locator('a[href^="/hosts"]').count(), 0);
  console.log("PASS browser 420123-byte round trip and restricted menu");
} finally {
  agent.kill();
  await browser.close();
}
