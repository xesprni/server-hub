import { fileURLToPath } from "node:url";
import { defineConfig, searchForWorkspaceRoot, type Plugin } from "vite";

// Allow retries only for rollup entries produced by this exact build. Never
// parse an import URL out of an exception, a route param or a server response.
const recovery: Plugin = {
  name: "portal-recovery-assets",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler(_, { bundle }) {
      if (!bundle) return;
      return Object.values(bundle).flatMap((entry) => {
        if (entry.type !== "chunk" || !entry.isDynamicEntry) return [];
        const path = entry.facadeModuleId?.replaceAll("\\", "/") ?? "";
        const language = path.match(/\/locales\/([\w-]+)\/(\w+)\.json$/);
        const route = path.match(/\/src\/\w+\/(\w+)\.tsx$/);
        const id = language ? language[1] + "-" + language[2] : route?.[1];
        if (!id) return [];
        const files = [
          entry.fileName,
          ...(entry.viteMetadata?.importedCss ?? []),
        ];
        return [
          {
            tag: "meta",
            injectTo: "head" as const,
            attrs: { name: "portal-chunk-" + id, content: files.join(",") },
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
  plugins: [clientBoundary, recovery],
  build: {
    license: { fileName: "bundled-licenses.json" },
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "ui-runtime",
              test: /node_modules\/(?:react(?:-dom|-router|-router-dom)?|scheduler)\//,
            },
            {
              name: "messages",
              test: /node_modules\/(?:intl-messageformat|@formatjs)\//,
            },
          ],
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    strictPort: true,
    fs: {
      strict: true,
      allow: [
        searchForWorkspaceRoot(fileURLToPath(new URL(".", import.meta.url))),
        fileURLToPath(new URL("../shared/web", import.meta.url)),
        fileURLToPath(new URL("../LICENSES", import.meta.url)),
      ],
    },
  },
  preview: { host: "127.0.0.1", strictPort: true },
});
