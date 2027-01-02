import { fileURLToPath } from "node:url";
import { defineConfig, searchForWorkspaceRoot, type Plugin } from "vite";
import tailwind from "@tailwindcss/vite";
const rejectPrefix: Plugin = {
  name: "reject-version-prefix",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (/^\/(?:api\/)?v\d+(?:\/|$)/.test(req.url || "")) {
        res.statusCode = 404;
        res.end();
        return;
      }
      next();
    });
  },
};
// Give failed imports an exact build-time retry URL, including their CSS.
// This is inert metadata: normal navigation retains Vite's lazy preloading.
const chunkAssets: Plugin = {
  name: "console-chunk-assets",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler(_html, { bundle }) {
      if (!bundle) return;
      const entries = Object.values(bundle).filter(
        (chunk) => chunk.type === "chunk" && chunk.isDynamicEntry,
      );
      return entries.flatMap((chunk) => {
        if (chunk.type !== "chunk") return [];
        const files = [
          chunk.fileName,
          ...(chunk.viteMetadata?.importedCss ?? []),
        ];
        return [
          {
            tag: "meta",
            injectTo: "head" as const,
            attrs: {
              name: "hub-chunk-" + chunk.name,
              content: files.join(","),
            },
          },
        ];
      });
    },
  },
};
// Both deployments are exclusively client-rendered. Promote the React
// client boundary from dependency modules to each emitted browser chunk.
const clientBoundary: Plugin = {
  name: "browser-client-boundary",
  apply: "build",
  enforce: "pre",
  transform(source, id) {
    if (!id.includes("/node_modules/") || !id.endsWith(".mjs")) return;
    const text = source.replace(/^(['"]use client['"];?)$/m, "");
    if (source !== text) return { code: text, map: null };
  },
  renderChunk(code) {
    return { code: '"use client";\n' + code, map: null };
  },
};
export default defineConfig({
  build: { license: { fileName: "bundled-licenses.json" } },
  server: {
    fs: {
      strict: true,
      allow: [
        searchForWorkspaceRoot(fileURLToPath(new URL(".", import.meta.url))),
        fileURLToPath(new URL("../portal/locales", import.meta.url)),
        fileURLToPath(new URL("../shared/web", import.meta.url)),
        fileURLToPath(new URL("../LICENSES", import.meta.url)),
      ],
    },
  },
  plugins: [clientBoundary, tailwind(), rejectPrefix, chunkAssets],
});
