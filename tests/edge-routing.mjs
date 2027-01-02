import test from "node:test";
import assert from "node:assert/strict";
import edge from "../console/edge.js";

for (const method of ["GET", "HEAD", "POST"]) {
  for (const [valid, paths] of [
    [
      true,
      [
        "/routing",
        "/routing/",
        "/commerce/plans",
        "/commerce/customers",
        "/commerce/channels",
        "/routing/sources",
        "/routing/sources/?source=4",
      ],
    ],
    [
      false,
      [
        "/commerce/channels/secrets",
        "/commerce/orders",
        "/commerce/channels/credentials",
        "/routing/plans",
        "/routing/download",
        "/routing/sources/4",
        "/routing//sources",
        "/routing/Sources",
        "/routing%2Fsources",
        "/routing/v1",
      ],
    ],
  ]) {
    for (const path of paths)
      test(method + " " + path, async () => {
        const origin = "https://console.example.invalid";
        let asset;
        const result = await edge.fetch(
          new Request(origin + path, { method }),
          {
            HUB_ORIGIN: origin,
            MONITOR_ORIGIN: origin,
            ASSETS: {
              fetch(req) {
                asset = req;
                return new Response(null);
              },
            },
          },
        );
        const status = valid ? (method === "POST" ? 405 : 200) : 404;
        assert.equal(result.status, status);
        assert.equal(result.headers.get("cache-control"), "no-store");
        if (status === 200) {
          assert.equal(asset.url, origin + "/");
          assert.equal(asset.method, method);
        } else assert.equal(asset, undefined);
      });
  }
}

for (const status of [404, 502, 200])
  test("discard upstream body " + status, async () => {
    let canceled = false;
    const origin = "https://console.example.invalid";
    const response = await edge.fetch(new Request(origin + "/assets/test.js"), {
      HUB_ORIGIN: origin,
      MONITOR_ORIGIN: origin,
      ASSETS: {
        fetch: () =>
          new Response(
            new ReadableStream({
              cancel() {
                canceled = true;
                throw Error("closed");
              },
            }),
            { status, headers: { "content-type": "text/html" } },
          ),
      },
    });
    assert.equal(response.status, status === 502 ? 503 : 404);
    assert(canceled);
  });

import { suite } from "./notice-edge.mjs";
suite(edge, false);
