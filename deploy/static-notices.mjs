// Run from a static application after Vite has recorded bundled modules.
import { copyFile, lstat, mkdir } from "node:fs/promises";
import { basename } from "node:path";
import { fontNotices, noticeFiles } from "../shared/web/static-notices.mjs";

const app = basename(process.cwd());
if (!["portal", "console"].includes(app))
  throw new Error("Run from the static application directory");
await mkdir("dist/LICENSES", { recursive: true });
async function copy(path, name) {
  if (!(await lstat(path)).isFile()) throw new Error("Invalid notice " + name);
  await copyFile(path, "dist/" + name);
}
for (const name of noticeFiles) await copy("../" + name, name);
if (app === "portal") {
  for (const [pkg, name] of fontNotices)
    await copy("node_modules/" + pkg + "/LICENSE", name);
}
