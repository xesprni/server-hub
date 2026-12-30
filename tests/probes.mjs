import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as secureServer } from "node:https";
import { spawn, execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  chmodSync,
} from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
const { BOOTSTRAP_KEY, MONITOR_URL, OPENSSL = "openssl" } = process.env;
const hub = process.env.TEST_HUB || "http://127.0.0.1:19818";
assert(
  hub.startsWith("http://127.0.0.1:") &&
    MONITOR_URL.startsWith("http://127.0.0.1:"),
);
const lab = mkdtempSync(resolve(".local/lab/probes-"));
console.log(lab);
const host = lab.split("/").at(-1);
const key = lab + "/local.key",
  cert = lab + "/ca.pem";
execFileSync(
  OPENSSL,
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "2",
    "-subj",
    "/CN=localhost",
    "-addext",
    "subjectAltName=DNS:localhost,IP:127.0.0.1",
    "-addext",
    "basicConstraints=critical,CA:false",
    "-keyout",
    key,
    "-out",
    cert,
  ],
  { stdio: "ignore" },
);
const server = createServer((req, res) => {
  res.statusCode = req.url === "/bad" ? 502 : 200;
  res.end("lab");
});
const tls = secureServer(
  { key: readFileSync(key), cert: readFileSync(cert) },
  (req, res) => res.end("lab"),
);
const listen = (s) =>
  new Promise((r) =>
    s.listen(0, "127.0.0.1", () => r("127.0.0.1:" + s.address().port)),
  );
const http = await listen(server),
  secure = await listen(tls);
const post = async (path, data, method = "POST") => {
  const r = await fetch(hub + path, {
    method,
    headers: {
      authorization: "Bearer " + BOOTSTRAP_KEY,
      "content-type": "application/json",
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  assert.equal(r.status, 200, path);
  return r.json();
};
const { enrollment } = await post("/enrollments", { host, group: "lab" });
const state = lab + "/state";
mkdirSync(state, { mode: 0o700 });
const probes = {
  web: { kind: "http", target: "http://" + http + "/" },
  bad: { kind: "http", target: "http://" + http + "/bad" },
  secure: { kind: "https", target: "https://" + secure, caFile: cert },
  tcp: { kind: "tcp", target: http },
  icmp: { kind: "icmp", target: "127.0.0.1", attempts: 2, carrier: "lab" },
  tls: {
    kind: "tls",
    target: secure,
    name: "localhost",
    caFile: cert,
    openssl: OPENSSL,
    warnSeconds: 30,
  },
  expiring: {
    kind: "tls",
    target: secure,
    name: "localhost",
    caFile: cert,
    openssl: OPENSSL,
    warnSeconds: 7 * 86400,
  },
};
const driver = lab + "/health";
writeFileSync(driver, "#!/bin/sh\necho healthy\n");
chmodSync(driver, 0o700);
const config = lab + "/policy.json";
writeFileSync(
  config,
  JSON.stringify({
    hub,
    state,
    monitor: MONITOR_URL,
    pollMs: 200,
    probeInterval: 1,
    probes,
    caps: ["monitor", "probe", "discover"],
    serviceMetrics: true,
    services: { demo: { runtime: "local", name: "demo", driver } },
  }),
);
const p = spawn("target/debug/agent", [config], {
  env: { PATH: process.env.PATH, ENROLLMENT: enrollment },
});
let ws;
try {
  for (let i = 0; i < 60; i++) {
    if ((await post("/hosts/" + host, null, "GET")).registered) break;
    await sleep(100);
  }
  await post(
    "/alert-rules",
    {
      host,
      rules: {
        idle: 2,
        fast: 2,
        probes: Object.keys(probes),
        channels: ["inbox"],
        failures: 1,
      },
    },
    "PUT",
  );
  for (let i = 0; i < 100; i++) {
    if ((await post("/alert-rules?host=" + host, null, "GET")).synced) break;
    await sleep(150);
  }
  const { ticket } = await post("/monitor-ticket", { host });
  ws = new WebSocket(
    MONITOR_URL.replace(/^http/, "ws") + "/live?ticket=" + ticket,
  );
  const frames = [];
  ws.onmessage = (ev) => frames.push(JSON.parse(ev.data));
  for (
    let i = 0;
    i < 80 && !frames.some((f) => f.samples.some((s) => s.source === "web"));
    i++
  )
    await sleep(500);
  const results =
    frames
      .find((f) => f.samples.some((s) => s.source === "web"))
      ?.samples?.slice(1) || [];
  const got = Object.fromEntries(results.map((s) => [s.source, s.ok]));
  console.log(got);
  assert.deepEqual(got, {
    "svc-demo": true,
    web: true,
    bad: false,
    secure: true,
    tcp: true,
    icmp: true,
    tls: true,
    expiring: false,
  });
  const line = results.find((s) => s.source === "icmp").detail;
  assert.equal(line.loss, 0);
  assert.equal(line.carrier, "lab");
  assert.equal(line.attempts, 2);
  writeFileSync(driver, "#!/bin/sh\nexit 1\n");
  for (
    let n = 0;
    n < 40 &&
    !frames.some((f) =>
      f.samples.some((s) => s.source === "svc-demo" && s.ok === false),
    );
    n++
  )
    await sleep(250);
  assert(
    frames.some((f) =>
      f.samples.some((s) => s.source === "svc-demo" && s.ok === false),
    ),
  );
  const sample = frames.find((f) => f.samples.some((s) => s.source === "web"))
    .samples[0];
  assert(
    sample.detail.memory > 0 &&
      sample.detail.ram > 0 &&
      sample.value >= 0 &&
      sample.detail.rx >= 0 &&
      sample.detail.disk.length > 0,
  );
  assert.equal(results.find((s) => s.source === "bad").value, null);
  await post("/hosts/" + host + "/policy", { policy: ["monitor"] }, "PUT");
  await sleep(1500);
  assert(ws.readyState >= 2);
  const renewed = await post("/monitor-ticket", { host });
  ws = new WebSocket(
    MONITOR_URL.replace(/^http/, "ws") + "/live?ticket=" + renewed.ticket,
  );
  ws.onmessage = (ev) => frames.push(JSON.parse(ev.data));
  await sleep(6000);
  assert.equal(frames.at(-1).samples.length, 1);
  console.log(
    "PASS isolated probes, HTTP 502, certificate expiry, loss, policy revoked",
  );
} finally {
  ws?.close();
  p.kill();
  server.close();
  tls.close();
}

// Wrangler can leave a closing TCP tunnel behind the close frame.
process.exit(0);
