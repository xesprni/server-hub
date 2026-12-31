// Destructive to the dedicated pair of synthetic unknown tasks only.
// Supply isolated retired host/task and release fixture IDs, never a live environment.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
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
const browser = await launch();
try {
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
    for (const key of [admin, second]) {
      const first = key === admin;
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
      await field.fill(digest);
      const response = p.waitForResponse(
        (r) => r.url() === hub + path && r.request().method() === "POST",
      );
      await submit.click();
      const r = await response;
      assert.equal(r.status(), 200);
      const result = await r.json();
      assert.equal(
        result.state,
        first ? "unknown" : task ? "resolved" : "aborted",
      );
      assert.equal(!!result.requires_second_admin, first);
      await drawer.getByRole("status").waitFor();
      if (first) {
        await call(path, proof, admin, 403);
        if (!task) {
          await p.reload();
          await button(p, "双人隔离核签").click();
          await drawer.getByText("不能复签自己的证据。").waitFor();
          assert(await submit.isDisabled());
        }
      }
      await p.close();
    }
    await call(path, proof, second, 409);
    console.log(
      "PASS",
      kind,
      "isolation prerequisites, invalid evidence, first signature, self rejection, countersignature, finality",
    );
  }
} finally {
  await browser.close();
}
