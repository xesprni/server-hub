// Two distinct loopback clients and the real edge share one TCP egress to the API.
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { once } from "node:events";
import edge from "../portal/edge.js";
const api = process.env.TEST_PORTAL,
  origin = process.env.PORTAL_ORIGIN;
for (const u of [api, origin]) assert.match(u, /^http:\/\/127\.0\.0\.1:\d+$/);
const mode = process.argv[2];
async function proxy(host) {
  const server = createServer(async (req, res) => {
    const request = new Request(origin + req.url, {
      method: req.method,
      headers: req.headers,
      body: req.method === "POST" ? "{}" : undefined,
    });
    const r = await edge.fetch(request, {
      PORTAL_API: api,
      PORTAL_ORIGIN: origin,
      CLIENT_IP_HEADER: "X-Test-Client",
      clientAddress: () => req.socket.remoteAddress,
    });
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(await r.text());
  });
  server.listen(0, host);
  await once(server, "listening");
  return {
    server,
    url:
      "http://" +
      (host === "::1" ? "[::1]" : host) +
      ":" +
      server.address().port +
      "/api",
  };
}
async function client(url) {
  const ctx = await fetch(url + "/auth/context");
  assert.equal(ctx.status, 200);
  const cookie = ctx.headers.get("set-cookie").split(";")[0];
  return async (i, status) => {
    const fake = "198.51.100." + ((i % 245) + 1);
    const result = await fetch(url + "/auth/logout", {
      method: "POST",
      body: "{}",
      headers: {
        origin,
        cookie,
        "content-type": "Application/JSON ; charset=utf-8",
        "x-portal-csrf": cookie.split("=")[1],
        "x-test-client": fake,
        "x-forwarded-for": fake,
        "cf-connecting-ip": fake,
        "x-real-ip": fake,
      },
    });
    assert.equal(result.status, status, "request " + i);
    assert.equal(
      (await result.json()).code,
      status === 429 ? "TOO_MANY" : "SESSION_EXPIRED",
    );
  };
}
if (mode === "trusted") {
  const v6 = await proxy("::1"),
    v4 = await proxy("127.0.0.1");
  try {
    const a = await client(v6.url),
      b = await client(v4.url);
    for (let n = 0; n < 120; n++) await a(n, 401);
    await a(121, 429);
    await b(122, 401);
  } finally {
    v4.server.close();
    v6.server.close();
  }
} else {
  const a = await client(api);
  for (let n = 0; n < 120; n++) await a(n, 401);
  await a(121, 429);
}
console.log("PASS", mode, "real write quota and forged client headers");
