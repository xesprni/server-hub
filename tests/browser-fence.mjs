// Destructive to the dedicated pair of synthetic unknown tasks only.
// Supply isolated retired host/task and release fixture IDs, never a live environment.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { hub, open, call, launch, admin, button } from "./console-browser.mjs";
const {
  TEST_SECOND: second,
  TEST_RETIRED: host,
  TEST_UNKNOWN: id,
  TEST_RELEASE: rid,
  TEST_RELEASE_HOST: releaseHost,
} = process.env;
assert(
  host?.startsWith("retired-task-") &&
    releaseHost?.startsWith("retired-release-"),
);
assert(/^\d+$/.test(id) && /^\d+$/.test(rid) && second && admin !== second);
assert((await call("/hosts/" + host)).revoked);
assert((await call("/hosts/" + releaseHost)).revoked);
const release = await call("/releases/" + rid);
assert.equal(release.state, "unknown");
assert.equal(release.plan.targets[release.cursor].host, releaseHost);
async function taskDrawer(p) {
  const section = p.locator(".recovery");
  if (!(await section.evaluate((el) => el.open)))
    await section.locator("summary").click();
  await section.locator("input").fill(id);
  await button(p, "双人隔离核签").click();
  const drawer = p.getByRole("dialog");
  await drawer.locator("[name=service]").fill("app");
  for (const box of await drawer.getByRole("checkbox").all()) await box.check();
  return drawer;
}
const browser = await launch();
try {
  for (const code of [401, 403]) {
    const name = "signer-" + randomUUID().slice(0, 10);
    const role = (permissions) =>
      call("/roles", { name, permissions, groups: ["retired"] });
    await role(["admin"]);
    const { key } = await call("/grants", { name, role: name });
    const p = await open(browser, key, "/hosts/" + host);
    await p.locator(".recovery").waitFor();
    const drawer = await taskDrawer(p);
    await drawer
      .locator("[name=evidence_sha256]")
      .fill(randomBytes(32).toString("hex"));
    const send = button(drawer, "提交隔离证据");
    await p.waitForFunction(
      () => !document.querySelector(".fence-form .btn-danger")?.disabled,
    );
    if (code === 401)
      await call("/grants", { name, role: name, enabled: false });
    else await role(["hosts"]);
    const failure = p.waitForResponse(
      (r) =>
        r.url() === hub + "/tasks/" + id + "/fence" &&
        r.request().method() === "POST",
    );
    await send.click();
    assert.equal((await failure).status(), code);
    await p.locator(".gate").waitFor();
    assert(
      await p.evaluate(
        () =>
          !sessionStorage.getItem("session") &&
          !document.querySelector(".workspace,dialog"),
      ),
    );
    await p.close();
    console.log(
      "PASS real task fence authorization loss clears the session",
      code,
    );
  }
  for (const kind of ["task", "release"]) {
    const task = kind === "task";
    const digest = randomBytes(32).toString("hex");
    const path = task
      ? "/tasks/" + id + "/fence"
      : "/releases/" + rid + "/decisions";
    const proof = {
      host: task ? host : releaseHost,
      service: "app",
      evidence_sha256: digest,
      isolated: true,
      ...(task ? {} : { action: "fence", task: release.history.at(-1).task }),
    };
    await call(path, { ...proof, isolated: false }, admin, 409);
    await call(path, { ...proof, evidence_sha256: "0".repeat(64) }, admin, 400);
    await call(path, { ...proof, service: "invalid" }, admin, 409);
    const replacement = randomBytes(32).toString("hex");
    const actors = task ? [admin, second] : [admin, second, admin];
    for (const [index, key] of actors.entries()) {
      const first = index === 0;
      const restarting = !task && index === 1;
      const submitted = task || first ? digest : replacement;
      const p = await open(
        browser,
        key,
        task ? "/hosts/" + host : "/releases/" + rid,
      );
      if (task) {
        const section = p.locator(".recovery");
        await section.waitFor();
        assert(!(await section.evaluate((e) => e.open)));
        await section.locator("summary").click();
        await section.locator("input").fill(id);
        assert(await button(section, "只读核实").isDisabled());
      } else await button(p, "只读核实").waitFor();
      await button(p, "双人隔离核签").click();
      const drawer = p.getByRole("dialog"),
        submit = button(drawer, "提交隔离证据");
      assert(await submit.isDisabled());
      if (task) await drawer.locator("[name=service]").fill("app");
      else
        assert.equal(
          await drawer.locator("[name=service]").inputValue(),
          "app",
        );
      const field = drawer.locator("[name=evidence_sha256]");
      const checks = drawer.getByRole("checkbox");
      assert.equal(await checks.count(), 3);
      for (const check of await checks.all()) await check.check();
      await field.fill("0".repeat(64));
      assert(await submit.isDisabled());
      if (!task && !first) {
        assert((await drawer.innerText()).includes("首签管理员"));
        await field.fill(randomBytes(32).toString("hex"));
        assert(await submit.isDisabled());
      }
      await field.fill(submitted);
      const restart = button(drawer, "提交新摘要并重新发起首签");
      if (restarting) {
        assert(await submit.isDisabled());
        await restart.click();
        const prompt = p.getByRole("dialog", { name: "确认操作" });
        await prompt.getByText(/原首签失效.*另一位在职管理员/).waitFor();
        await button(prompt, "取消").click();
        assert.equal(
          (await call("/releases/" + rid)).history.at(-1).evidence,
          digest,
        );
        await restart.click();
      }
      const response = p.waitForResponse(
        (r) => r.url() === hub + path && r.request().method() === "POST",
      );
      if (restarting) await button(p, "确认执行").click();
      else await submit.click();
      const r = await response;
      assert.equal(r.status(), 200);
      const result = await r.json();
      assert.equal(
        result.state,
        first || restarting ? "unknown" : task ? "resolved" : "aborted",
      );
      assert.equal(!!result.requires_second_admin, first || restarting);
      await drawer.getByRole("status").waitFor();
      if (restarting) {
        const updated = await call("/releases/" + rid);
        assert.equal(updated.state, "unknown");
        assert.equal(updated.history.at(-1).evidence, replacement);
        assert.notEqual(updated.history.at(-1).by, updated.history.at(-2).by);
        await drawer.getByText(/等待另一位管理员复签/).waitFor();
        console.log(
          "PASS different digest requires explicit confirmation and replaces first signer without clearing the release",
        );
      }
      if (first || restarting) {
        await call(path, { ...proof, evidence_sha256: submitted }, key, 403);
        if (!task) {
          await p.reload();
          await button(p, "双人隔离核签").click();
          await drawer.getByText("不能复签自己的证据。").waitFor();
          await field.fill(submitted);
          for (const box of await checks.all()) await box.check();
          assert(await submit.isDisabled());
          assert.equal(await restart.count(), 0);
        } else {
          await button(drawer, "关闭").click();
          await drawer.waitFor({ state: "hidden" });
          await taskDrawer(p);
          await field.fill(digest);
          const denied = p.waitForResponse(
            (r) => r.url() === hub + path && r.status() === 403,
          );
          const checked = p.waitForResponse(
            (r) => r.url() === hub + "/me" && r.status() === 200,
          );
          await submit.click();
          await Promise.all([denied, checked]);
          await drawer
            .getByRole("alert")
            .filter({ hasText: "不能复签自己的证据" })
            .waitFor();
          assert(await p.evaluate(() => !!sessionStorage.getItem("session")));
          assert(await p.locator(".workspace").isVisible());
          console.log(
            "PASS task self-signature refused in place after real authorized identity recheck",
          );
        }
      }
      await p.close();
    }
    await call(path, proof, second, 409);
    if (!task) assert.equal((await call("/releases/" + rid)).state, "aborted");
    console.log(
      "PASS",
      kind,
      "isolation prerequisites, invalid evidence, first signature, self rejection, countersignature, finality",
    );
  }
} finally {
  await browser.close();
}
