// A disposable grant on a separate local display. WS_MODULE points to ws.
import { createRequire } from "node:module";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const {
  TEST_HUB: hub,
  DISPLAY_ORIGIN: site,
  BOOTSTRAP_KEY: admin,
  TEST_GROUP: group,
} = process.env;
for (const url of [hub, site]) assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(group && admin);
const WS = createRequire(import.meta.url)(process.env.WS_MODULE || "ws");
const name = "board" + randomUUID();
async function post(path, data) {
  const r = await fetch(hub + path, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + admin,
      "content-type": "application/json",
    },
    body: JSON.stringify(data),
    redirect: "error",
  });
  assert.equal(r.status, 200);
  return r.json();
}
const { key } = await post("/display-grants", {
  name,
  groups: [group],
  days: 1,
});
const connect = async () => {
  const ws = new WS(site.replace("http:", "ws:") + "/stream", { origin: site });
  ws.frames = 0;
  ws.on("message", (raw) => {
    ws.frames++;
    const { rows } = JSON.parse(raw);
    assert(rows.length);
    for (const row of rows)
      assert.deepEqual(Object.keys(row).sort(), [
        "cpu",
        "disk",
        "memory",
        "online",
      ]);
  });
  await once(ws, "open");
  const ready = once(ws, "message");
  ws.send(key);
  await ready;
  return ws;
};
const timer = setTimeout(() => {
  console.error("protocol timeout");
  process.exit(1);
}, 140000);
const a = await connect();
let active = true;
const pulse = setInterval(() => {
  if (active && a.readyState === WS.OPEN) {
    a.ping("alive");
    a.pong("reply");
  }
}, 40);
const closed = once(a, "close");
const result = await Promise.race([
  once(a, "message").then(() => true),
  closed.then(() => false),
]);
console.log("second frame after control traffic", result);
assert(result);
const b = await connect(),
  c = await connect(),
  d = await connect();
for (const [socket, input] of [
  [b, "invalid"],
  [c, Buffer.from("invalid")],
  [d, null],
]) {
  const end = once(socket, "close");
  if (input) socket.send(input);
  else socket.close(1000);
  assert.equal((await end)[0], input ? 1008 : 1000);
}
const t = Date.now();
await post("/display-grants/" + name + "/revoke", {});
const frames = a.frames;
assert.equal((await closed)[0], 1008);
active = false;
clearInterval(pulse);
clearTimeout(timer);
assert(Date.now() - t < 4200);
assert.equal(a.frames, frames);
console.log(
  "PASS control traffic, text/binary policy, normal close and revoke ms",
  Date.now() - t,
);
