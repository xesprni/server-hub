// Real role grants and host projections, including more than seven peers.
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import {
  button,
  call,
  host,
  hub,
  launch,
  open,
  site,
} from "./console-browser.mjs";
const group = "switch-" + randomUUID().slice(0, 9);
const registered = [];
async function grant(menus, accessGroup = group) {
  const name = "operator-" + randomUUID().slice(0, 10);
  await call("/roles", {
    name,
    groups: [accessGroup],
    permissions: ["hosts", "monitor", "rules"],
    menus,
  });
  return (await call("/grants", { name, role: name })).key;
}
async function register(id, team, caps) {
  const { enrollment } = await call("/enrollments", { host: id, group: team });
  await call(
    "/agent/register",
    { protocol: 1, os: "linux", arch: "aarch64", version: "lab", caps },
    enrollment,
  );
}
const browser = await launch();
try {
  for (let i = 0; i < 11; i++) {
    const id = group + "-" + String(i).padStart(2, "0");
    await register(id, group, ["monitor"]);
    registered.push(id);
  }
  const foreign = group + "-foreign",
    limited = group + "-restricted";
  await register(foreign, group + "-other", ["monitor"]);
  await register(limited, group, []);
  const current = registered[3];
  for (const mode of ["monitor", "hosts"]) {
    const key = await grant([mode]);
    const path = "/" + mode + "/" + current;
    const source = mode === "hosts" ? "/hosts" : "/monitor-overview";
    const directory = await call(source, undefined, key);
    assert.deepEqual(
      directory.map((h) => h.id),
      mode === "hosts" ? [...registered, limited] : registered,
    );
    const peers = registered.filter((id) => id !== current).slice(0, 7);
    if (mode === "monitor") {
      const short = await call(
        "/monitor-overview?host=" + current,
        undefined,
        key,
      );
      assert.deepEqual(short[0].switches, peers);
    }
    const p = await open(browser, key, path + "?preserve=1#active");
    const reads = [];
    p.on("request", (r) => {
      if (r.url().startsWith(hub) && r.method() === "GET")
        reads.push(r.url().slice(hub.length));
    });
    await p.locator(".quick-switch summary").click();
    const links = p.locator('.host-switch a[href^="/' + mode + '/"]');
    await links.nth(7).waitFor();
    assert.deepEqual(await links.allTextContents(), [current, ...peers]);
    assert.equal(reads.includes("/monitor-overview"), false);
    const search = p.locator(".host-switch input");
    await search.fill("  " + registered[10].toUpperCase() + " ");
    await links.filter({ hasText: registered[10] }).waitFor();
    assert.deepEqual(await links.allTextContents(), [registered[10]]);
    assert(reads.includes(source));
    assert(!reads.includes(mode === "hosts" ? "/monitor-overview" : "/hosts"));
    await search.fill(foreign);
    assert.equal(await links.count(), 0);
    await search.fill(limited);
    assert.equal(await links.count(), Number(mode === "hosts"));
    await search.fill(registered[8]);
    await links.click();
    await p.waitForURL(
      site + "/" + mode + "/" + registered[8] + "?preserve=1#active",
    );
    await p.locator(".workbench-head").waitFor();
    await p.close();
    console.log(
      "PASS",
      mode,
      "scoped directory, ordering, ninth and eleventh match, case and whitespace",
    );
  }
  for (const key of ["none", "notifications", "alerts", "billing"]) {
    const menus = ["monitor", "hosts"];
    if (key !== "none") menus.push(key);
    const token = await grant(menus, process.env.TEST_GROUP);
    const p = await open(browser, token, "/hosts/" + host);
    const reads = [];
    p.on("request", (r) => {
      if (r.url().startsWith(hub)) reads.push(new URL(r.url()).pathname);
    });
    const rules = key === "alerts",
      events = key === "notifications",
      billing = key === "billing";
    const check = async () => {
      await p.locator(".workbench-head").waitFor();
      assert.equal(
        await p.locator('nav a[href*="tab=alerts"]').count(),
        Number(rules || events),
      );
      assert.equal(
        await p.locator('nav a[href*="tab=billing"]').count(),
        Number(billing),
      );
      assert.equal(await button(p, "告警规则").count(), Number(rules));
    };
    await check();
    await p.goto(site + "/monitor/" + host + "?tab=alerts");
    await check();
    if (rules || events) {
      await button(p, "监控用量").waitFor();
      assert.equal(await button(p, "告警事件").count(), Number(events));
      await p
        .locator(rules ? ".record-fields" : "section table tbody tr")
        .first()
        .waitFor();
    } else await p.locator(".chart-stage").first().waitFor();
    assert.equal(reads.includes("/alert-rules"), rules);
    assert.equal(reads.includes("/incidents"), events);
    reads.length = 0;
    await p.goto(site + "/monitor/" + host + "?tab=billing");
    await check();
    if (!billing) await p.locator(".chart-stage").first().waitFor();
    assert.equal(await button(p, "月流量设置").count(), Number(billing));
    assert.equal(await button(p, "地区与续费").count(), Number(billing));
    assert(!reads.includes("/incidents") && !reads.includes("/alert-rules"));
    await p.goto(site + "/monitor/" + host);
    await p.locator(".chart-stage").first().waitFor();
    assert.equal(await button(p, "校正与限额").count(), Number(billing));
    await p.close();
    console.log(
      "PASS",
      key,
      "both workbench routes, direct tab and edit/read guards",
    );
  }
} finally {
  await browser.close();
}
