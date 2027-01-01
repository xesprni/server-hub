// Start the two installed Vite servers on ephemeral loopback listeners.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { createServer as listener } from "node:net";
import { once } from "node:events";

const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT || "playwright",
);
const host = "127.0.0.1";
async function freePort() {
  const socket = listener().listen(0, host);
  await once(socket, "listening");
  const { port } = socket.address();
  socket.close();
  await once(socket, "close");
  return port;
}
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const [app, consumer] of [
    ["console", "/src/commerce/CustomerServices.tsx"],
    ["portal", "/src/shop/Meter.tsx"],
  ]) {
    const base = new URL("../" + app + "/", import.meta.url);
    const root = fileURLToPath(base);
    const { createServer, searchForWorkspaceRoot } = await import(
      pathToFileURL(createRequire(base).resolve("vite"))
    );
    const port = await freePort();
    const server = await createServer({
      root,
      server: { host, port, strictPort: true },
    });
    try {
      await server.listen();
      const fs = server.config.server.fs;
      assert(fs.strict);
      const allowed = fs.allow.map((p) => resolve(p));
      assert(allowed.includes(resolve(searchForWorkspaceRoot(root))));
      assert(allowed.includes(resolve(root, "../shared/web")));
      if (app === "console")
        assert(allowed.includes(resolve(root, "../portal/locales")));
      assert(
        !allowed.includes(resolve(root, "..")) &&
          !allowed.includes(resolve(root, "../shared")),
      );

      const origin = "http://" + host + ":" + port;
      const page = await browser.newPage();
      await page.goto(origin + "/@vite/client");
      const module = await page.request.get(origin + consumer);
      assert.equal(module.status(), 200);
      assert.match(module.headers()["content-type"], /javascript/);
      const bytes = (await module.text()).match(
        /["']([^"']+\/shared\/web\/bytes\.ts(?:\?[^"']*)?)["']/,
      )?.[1];
      assert(bytes?.startsWith("/@fs/"));
      const actual = await page.request.get(origin + bytes);
      assert.equal(actual.status(), 200);
      assert.match(actual.headers()["content-type"], /javascript/);
      assert(!/^\s*</.test(await actual.text()));
      const result = await page.evaluate(
        async ([source, url]) => {
          await import(source);
          const { formatBytes } = await import(url);
          return [
            formatBytes(600000000000n, "zh-CN"),
            formatBytes(1600000000000n, "en"),
          ];
        },
        [consumer, bytes],
      );
      assert.deepEqual(result, ["600 GB", "1.6 TB"]);
      // The public source manifest is a harmless sibling outside the allowlist.
      const other = await page.request.get(
        origin + "/@fs/" + resolve(root, "../shared/Cargo.toml"),
      );
      assert.equal(other.status(), 403);
      await page.close();
      console.log(
        "PASS",
        app,
        "Vite dev consumer + shared module executed, strict sibling denial",
      );
    } finally {
      await server.close();
    }
  }
} finally {
  await browser.close();
}
