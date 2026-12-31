// Only for an isolated bootstrap lab with sample accounts and subscription data.
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const {
  BOOTSTRAP_KEY: admin,
  CONSOLE_ORIGIN: site,
  TEST_HUB: hub,
} = process.env;
for (const url of [hub, site]) assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
const post = async (path, data) => {
  const r = await fetch(hub + path, {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: "Bearer " + admin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
  assert.equal(r.status, 200);
  return r.json();
};
const b = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const [path, permission, code] of [
    ["subscriptions", "subscriptions", 403],
    ["hosts", "hosts", 401],
    ["audit-events", "audit", 403],
  ]) {
    const name = "recheck" + randomUUID().slice(0, 12);
    const set = (permissions) =>
      post("/roles", {
        name,
        permissions,
        groups: [process.env.TEST_GROUP || name],
      });
    await set([permission]);
    const { key } = await post("/grants", { name, role: name });
    const p = await b.newPage({ locale: "zh-CN" });
    p.setDefaultTimeout(6000);
    await p.goto(site + "/" + path);
    await p.locator("input[name=key]").fill(key);
    await p.locator(".gate .btn-primary").click();
    await p.locator(".record-table tbody tr").first().waitFor();
    if (path === "audit-events") {
      await p.locator(".record-table tbody button").first().click();
      await p.getByRole("dialog").waitFor();
    }
    if (code === 401)
      await post("/grants", { name, role: name, enabled: false });
    else await set([]);
    const response = p.waitForResponse(
      (r) => r.request().method() === "GET" && r.url() === hub + "/" + path,
    );
    await p.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange")),
    );
    assert.equal((await response).status(), code);
    await p.locator(".gate").waitFor();
    assert(
      await p.evaluate(
        () =>
          !document.querySelector("dialog,.workspace,tr") &&
          !sessionStorage.getItem("session"),
      ),
    );
    console.log("PASS real revocation", path, code);
    await p.close();
  }
} finally {
  await b.close();
}
