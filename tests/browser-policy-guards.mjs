// Run only in the same disposable routing lab as browser-policy-disable.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { admin, site, call } from "./console-browser.mjs";
import { copy } from "./policy-fixture.mjs";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
assert(admin && process.env.LAB_DB?.startsWith("hub-lab-layer-p1-"));
const { id, spec, group } = await copy("mihomo");
const base = "/api/routing/plans/" + id + "/";
const history = async () => (await call(base + "history")).draft;
const save = (body, status = 200, key = admin) =>
  call(
    base + "draft",
    { id, revision: 1, name: "Check", group, ...body },
    key,
    status,
    "PATCH",
  );
const name = "check-" + randomUUID().slice(0, 8);
await call("/roles", { name, permissions: ["routing-read"], groups: [group] });
const reader = await call("/grants", { name, role: name });
await save({ spec, policyChange: true }, 403, reader.key);
const bad = structuredClone(spec);
bad.proxyGroups.find((g) => g.id === "AI").disabled = true;
await save({ spec: bad }, 409);
const direct = structuredClone(spec);
direct.terminal = "DIRECT";
direct.proxyGroups.find((g) => g.id === "Final").disabled = true;
direct.sources
  .flatMap((x) => x.items)
  .find((r) => r.target === "Final").target = "DIRECT";
await save({ spec: direct }, 409);
assert(!(await history()));
console.log(
  "PASS forbidden actor, dangling targets and unconfirmed DIRECT rejected without partial writes",
);

const solo = structuredClone(spec);
solo.proxyGroups = [
  {
    id: "Only",
    name: "Only",
    type: "select",
    members: [{ kind: "builtin", value: "DIRECT" }],
  },
];
solo.terminal = "Only";
const profile = solo.distribution.profile;
for (const r of [
  ...solo.rules,
  ...solo.additions,
  ...solo.sources.flatMap((x) => x.items),
  ...profile.before,
  ...profile.after,
  ...profile.guards,
  ...profile.bypass,
  ...profile.exceptions,
]) {
  if (!["REJECT", "DIRECT"].includes(r.target)) r.target = "Only";
}
const single = { group, name, spec: solo };
const approved = await call("/routing/preview", { ...single, kind: "plan" });
assert(approved.valid);
const last = await call("/routing/plans", {
  ...single,
  versions: approved.versions,
  groupProof: approved.groupProof,
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    locale: "zh-CN",
    viewport: { width: 1440, height: 900 },
    contrast: "more",
  });
  page.setDefaultTimeout(10000);
  const failures = [];
  page.on("console", (m) => {
    if (m.type() === "error") failures.push("console");
  });
  page.on("pageerror", () => failures.push("page"));
  page.on("response", (r) => {
    if (r.status() >= 400) failures.push(r.status());
  });
  let patches = 0;
  page.on("request", (r) => {
    if (r.method() === "PATCH" && r.url().endsWith("/draft")) patches++;
  });
  await page.addInitScript(() => {
    localStorage.setItem("hub.theme", "titanium");
    localStorage.setItem("hub.mode", "dark");
    localStorage.setItem("hub.language", "zh");
  });
  await page.goto(site + "/routing?plan=" + last.id);
  await page.locator("input[name=key]").fill(admin);
  await page.locator(".gate .btn-primary").click();
  const only = page.getByRole("switch", { name: /策略组 Only/ });
  await only.focus();
  assert.equal(await only.getAttribute("aria-disabled"), "true");
  assert.equal(await only.evaluate((e) => getComputedStyle(e).opacity), "0.45");
  await page
    .getByRole("tooltip")
    .filter({ hasText: "方案至少需保留 1 个启用策略组" })
    .first()
    .waitFor();
  await page.keyboard.press("Space");
  assert.equal(patches, 0);
  assert.equal(await only.getAttribute("aria-checked"), "true");
  console.log("PASS focusable last group with visible reason and no write");
  await page.goto(site + "/routing?plan=" + id);
  const dialog = page.getByRole("dialog");
  const toast = page.locator(".policy-toast");
  const toggle = page.getByRole("switch", { name: /策略组 AI，/ });
  await toggle.focus();
  await page.keyboard.press("Space");
  await dialog.waitFor();
  assert(await dialog.evaluate((e) => e.contains(document.activeElement)));
  const submit = dialog.locator("footer .btn-primary");
  await dialog.locator(".btn-primary:enabled").waitFor();
  await dialog.getByLabel("统一替换为").selectOption("OpenAI");
  assert(await submit.isDisabled());
  await dialog.getByLabel("统一替换为").selectOption("Default");
  await dialog.getByLabel("统一改投至").selectOption("DIRECT");
  await dialog.getByRole("checkbox").check();
  await dialog.getByLabel("统一改投至").selectOption("Google");
  await dialog.getByLabel("统一改投至").selectOption("DIRECT");
  assert.equal(await dialog.getByRole("checkbox").isChecked(), false);
  assert(await submit.isDisabled());
  await dialog.getByLabel("统一改投至").selectOption("Default");
  await dialog.locator(".btn-primary:enabled").waitFor();
  await submit.evaluate((button) => {
    button.click();
    button.click();
  });
  await dialog.waitFor({ state: "detached" });
  await toast.waitFor();
  assert.equal(patches, 1);
  const applied = await history();
  assert.equal(applied.revision, 1);
  await toast.getByText("撤销").click();
  await toast.waitFor({ state: "detached" });
  assert.equal(await history(), null);
  assert.deepEqual(
    (await call("/routing/plans")).find((p) => p.id === id).spec,
    spec,
  );
  console.log(
    "PASS keyboard, confirmation reset, double activation sends one atomic PATCH, complete impact undo",
  );
  const free = page.getByRole("switch", { name: /策略组 Unbound/ });
  await free.click();
  await toast.waitFor();
  const next = await history();
  await page.getByRole("button", { name: "下移策略组", exact: true }).click();
  await toast.waitFor({ state: "detached" });
  await page.getByText("未保存", { exact: true }).waitFor();
  assert.equal(patches, 3);
  const winner = await save({
    ...next.body,
    name: "Subsequent",
    draft_revision: next.revision,
  });
  await save({ ...next.body, draft_revision: next.revision }, 409);
  assert.deepEqual((await history()).body, winner.body);
  assert.deepEqual(failures, []);
  console.log(
    "PASS later edits invalidate Undo; stale revision after concurrent save rejected; zero browser errors",
  );
} finally {
  await browser.close();
}
