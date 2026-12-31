import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { randomBytes } from "node:crypto";
export { launch, button, open, admin, call, site } from "./console-browser.mjs";
export const {
  PORTAL_ORIGIN: portal,
  TEST_PORTAL: api,
  PORTAL_MAILBOX: mail,
} = process.env;
for (const v of [portal, api]) assert.match(v, /^http:\/\/127\.0\.0\.1:\d+$/);
assert(process.env.LAB_DB.startsWith("hub-lab-layer-p1-"));
export const password = () => randomBytes(20).toString("hex");
export async function receipt(address, kind) {
  assert.equal((await stat(mail)).mode & 0o077, 0);
  for (const path of await readdir(mail)) {
    if (!path.endsWith(".json")) continue;
    const file = mail + "/" + path;
    const row = JSON.parse(await readFile(file, "utf8"));
    if (row.email === address && row.purpose === kind) {
      assert.equal((await stat(file)).mode & 0o777, 0o600);
      return row.code;
    }
  }
  throw Error("Missing receipt");
}
export const input = (p, name) => p.locator('[name="' + name + '"]');
export const fill = (p, name, value) => input(p, name).fill(value);
export const submit = (p) => p.locator("button[type=submit]").click();
export function watch(p, expected = []) {
  const issues = [];
  p.setDefaultTimeout(8000);
  p.on("pageerror", (e) => issues.push(e.name));
  p.on("console", (m) => {
    if (
      m.type() === "error" &&
      !expected.some((s) => m.text().includes(String(s)))
    )
      issues.push("console error");
  });
  p.on("response", (r) => {
    if (r.status() >= 400 && !expected.includes(r.status()))
      issues.push(new URL(r.url()).pathname + " " + r.status());
  });
  p.on("request", (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).hostname !== "127.0.0.1")
      issues.push("external request");
  });
  return () => assert.deepEqual(issues, []);
}
export async function register(p, lang = "zh-CN") {
  const email = password().slice(0, 18) + "@example.test",
    secret = password();
  await p.goto(portal + "/auth/register?lang=" + lang);
  await fill(p, "email", email);
  await fill(p, "password", secret);
  const sent = p.waitForResponse(
    (r) => r.url() === portal + "/api/auth/register",
  );
  await submit(p);
  const response = await sent;
  assert.equal(response.status(), 202);
  assert.equal((await response.body()).length, 0);
  await input(p, "code").waitFor();
  await fill(p, "code", await receipt(email, "verify"));
  await submit(p);
  await p.locator(".preferences").waitFor();
  return { email, secret };
}
export async function login(p, { email, secret }, lang = "zh-CN") {
  await p.goto(portal + "/auth?lang=" + lang);
  await fill(p, "email", email);
  await fill(p, "password", secret);
  await submit(p);
}
export async function json(path) {
  const r = await fetch(portal + "/api" + path, { redirect: "error" });
  assert.equal(r.status, 200);
  return r.json();
}
