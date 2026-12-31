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
