import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
const { MONITOR_URL: origin, CONTROL_KEY: key } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
const id = "fail" + randomUUID().slice(0, 12);
const now = () => Math.floor(Date.now() / 1000);
const seen = new Map(),
  hits = [];
const server = createServer((req, res) => {
  let text = "";
  req.on("data", (b) => (text += b));
  req.on("end", () => {
    const raw = JSON.parse(text);
    const e = raw.text ? JSON.parse(raw.text) : raw;
    if (e.host.startsWith(id)) {
      hits.push([e.host, req.url, e.id]);
      seen.set(e.id + req.url, e);
    }
    res.end('{"ok":true}');
  });
});
server.listen(19819, "127.0.0.1");
async function post(op, body, secret = key, code = 200) {
  const r = await fetch(origin + "/" + op, {
    method: "POST",
    headers: { Authorization: "Bearer " + secret },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  assert.equal(r.status, code, op);
  if (code === 200) return r.json();
}
const control = (lab, faults, host = id) =>
  post("usage", { host, lab, faults });
const config = (host, token, revision, channels = ["webhook", "telegram"]) =>
  post("configure", {
    host,
    digest: token ? createHash("sha256").update(token).digest("hex") : null,
    revision,
    rules: { channels, offline: 900, failures: 1 },
  });
const sample = (host, token, seq, ok, code) =>
  post(
    "sample",
    { host, seq, at: now(), samples: [{ source: "host", ok, value: 1 }] },
    token,
    code,
  );
const events = (host) => post("incidents", { host });
const cases = {
  async rotate() {
    assert((await control("expireSession")).expired);
    const h = id + "rotate",
      a = randomUUID(),
      b = randomUUID();
    await config(h, a, 1, []);
    await sample(h, a, 1, false);
    await delay(600);
    assert.equal((await events(h)).length, 1);
    await config(h, null, 2);
    await config(h, b, 3, []);
    await config(h, a, 1, []);
    await sample(h, a, 2, true, 401);
    await sample(h, b, 1, true);
    await delay(500);
    const old = await events(h);
    console.log(
      "after rotation",
      old.map((e) => e.status),
      await control("state", [], h),
    );
    assert(!old.some((e) => e.status === "recovered"));
    await sample(h, b, 2, false);
    await delay(400);
    assert.equal(
      (await events(h)).filter((e) => e.status === "resource").length,
      1,
    );
    await config(h, null, 4);
    assert.equal((await control("state", [], h)).failures, 0);
    console.log(
      "PASS epoch isolation, no ghost recovery, first fresh failure delivered and no leaked latch",
    );
  },
  async disk() {
    await control("set", ["flush", "prune"]);
    const calls = await control("tick");
    console.log("full disk attempts", calls);
    assert(calls.prune > 0 && calls.flush > 0);
    await control("set", ["flush"]);
    assert((await control("tick")).prune > 0);
    await control("set", ["prune"]);
    assert((await control("tick")).flush > 0);
    await control("set", []);
    const done = await control("tick");
    assert(done.flush > 0 && done.prune > 0);
    console.log("PASS flush and prune failures isolated both directions");
  },
  async alerts() {
    for (const faults of [
      ["record"],
      ["claim"],
      ["all"],
      ["lost:record"],
      ["lost:webhook"],
    ]) {
      const h = id + randomUUID().slice(0, 7),
        token = randomUUID();
      await control("set", faults);
      if (faults.includes("claim")) {
        const check = await control("testLease");
        assert(check.denied && check.calls > 0);
        console.log(
          "PASS legacy D1 claim actually failed before independent delivery",
        );
      }
      if (faults.includes("all")) {
        await post(
          "history",
          { host: h, from: now() - 60, until: now() },
          key,
          503,
        );
        await post("incidents", { hosts: [h], after: 0 }, key, 503);
      }
      await config(h, token, 1);
      await sample(h, token, 1, false);
      await delay(850);
      const first = hits.filter(([host]) => host === h);
      console.log("fault", faults[0], "receiver calls", first.length);
      assert.equal(first.length, 2);
      await sample(h, token, 2, false);
      await control("set", []);
      await delay(2400);
      await control("drain");
      await delay(500);
      const history = await events(h),
        delivered = hits.filter(([host]) => host === h);
      assert.equal(history.length, 1);
      assert(delivered.every(([, , event]) => event === history[0].id));
      assert.equal(delivered.filter(([, p]) => p === "/telegram").length, 1);
      assert.equal(
        delivered.filter(([, p]) => p === "/alert").length,
        faults[0] === "lost:webhook" ? 2 : 1,
      );
      assert.equal(new Set(delivered.map(([, p, e]) => e + p)).size, 2);
    }
    console.log(
      "PASS receiver ACK loss reuses id, concurrent drain, retries and unique D1 reconciliation",
    );
  },
};
try {
  await cases[process.argv[2]]();
} finally {
  await control("set", []).catch(() => {});
  server.closeAllConnections();
  server.close();
}
