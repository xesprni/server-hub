import { defineConfig, type Plugin } from "vite";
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
export default defineConfig({ plugins: [tailwind(), rejectPrefix] });
