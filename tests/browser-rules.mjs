import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { trace } from "../console/src/chart.ts";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  TEST_HUB: hub = "http://127.0.0.1:19818",
  CONSOLE_ORIGIN: site,
  BOOTSTRAP_KEY: key,
} = process.env;
for (const url of [hub, site]) assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(url));
assert.equal(trace([{ value: 1, at: 4 }], "host", "live").dots[0].x, 300);
const name = "rules" + randomUUID();
async function send(
  path,
  data,
  actor = key,
  method = data ? "POST" : "GET",
  status = 200,
) {
  const res = await fetch(hub + path, {
    method,
    headers: {
      Authorization: "Bearer " + actor,
      "Content-Type": "application/json",
    },
    body: data ? JSON.stringify(data) : undefined,
    redirect: "error",
  });
  assert.equal(res.status, status, path);
  if (res.ok) return res.json();
}
const { enrollment } = await send("/enrollments", { host: name, group: name });
await send(
  "/agent/register",
  {
    os: "linux",
    arch: "aarch64",
    version: "lab",
    caps: ["monitor"],
    protocol: 1,
  },
  enrollment,
);
await send("/roles", {
  name,
  permissions: ["monitor", "rules"],
  groups: [name],
});
const credential = (await send("/grants", { name, role: name })).key;
const rules = {
  failures: 8,
  idle: 73,
  offline: 427,
  muteUntil: 123,
  targets: { site: { failures: 2, max: 312 } },
  priority: "high",
  probes: ["site"],
  channels: ["inbox"],
};
await send("/alert-rules", { host: name, rules }, key, "PUT");
const current = () => send("/alert-rules?host=" + name, null, credential);
const initial = await current();
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(site + "/monitor/" + name);
  await page.locator("input[type=password]").fill(credential);
  await page.getByRole("button", { name: "登录" }).click();
  await page.getByRole("button", { name: "告警规则", exact: true }).click();
  const dialog = page.getByRole("dialog");
  assert.equal(await dialog.locator("[name=offline]").inputValue(), "427");
  const mute = dialog.locator("[name=muteUntil]");
  assert.equal(await mute.getAttribute("type"), "datetime-local");
  assert.equal(
    await mute.evaluate((el) => new Date(el.value).getTime()),
    123000,
  );
  assert.equal(await dialog.locator("textarea").count(), 0);
  assert.equal(await dialog.locator('[name="max.site"]').inputValue(), "312");
  await dialog.locator("[name=failures]").fill("6");
  const put = page.waitForResponse(
    (r) => r.url() === hub + "/alert-rules" && r.request().method() === "PUT",
  );
  await dialog.getByRole("button", { name: "配置监控规则" }).click();
  assert.equal((await put).status(), 200);
  const after = await current();
  for (const [field, value] of Object.entries(rules))
    assert.deepEqual(after.rules[field], field === "failures" ? 6 : value);
  await send(
    "/alert-rules",
    { host: name, revision: initial.revision, rules },
    credential,
    "PUT",
    409,
  );
  assert.equal((await current()).rules.failures, 6);
  console.log(
    "PASS rules-only editable monitor, preserves unrelated values and rejects stale editor; one-point chart visible",
  );
} finally {
  await browser.close();
}
