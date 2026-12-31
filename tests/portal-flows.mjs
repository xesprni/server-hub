import {
  launch,
  watch,
  portal,
  api,
  register,
  login,
  fill,
  submit,
  input,
  password,
  receipt,
  json,
  button,
} from "./portal-browser.mjs";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
function otp(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = Array.from(secret, (s) =>
    alphabet.indexOf(s).toString(2).padStart(5, "0"),
  ).join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((s) => parseInt(s, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  return String(
    (mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1000000,
  ).padStart(6, "0");
}
const b = await launch();
try {
  const p = await b.newPage({ locale: "zh-CN" }),
    check = watch(p, [401]);
  const user = await register(p);
  const cookies = await p.context().cookies();
  assert(
    cookies.some(
      (c) => c.httpOnly && c.sameSite === "Lax" && c.path === "/api/",
    ),
  );
  assert(
    !(await p.evaluate(() =>
      Object.keys(localStorage).some((k) => /session|secret|password/i.test(k)),
    )),
  );
  await fill(p, "nickname", "Harbor");
  await input(p, "timezone").selectOption("Asia/Taipei");
  await button(p, "保存更改").click();
  await p.getByRole("status").waitFor();
  await p.reload();
  await p.getByRole("heading", { name: "Harbor" }).waitFor();
  const q = await b.newPage({ locale: "zh-CN" });
  const checkQ = watch(q);
  await login(q, user);
  await q.locator(".preferences").waitFor();
  await p.goto(portal + "/account/security");
  const devices = p.locator(".device");
  await devices.nth(1).waitFor();
  await button(p, "退出这个设备").click();
  await button(p.locator(".confirmation"), "退出这个设备").click();
  await devices.nth(1).waitFor({ state: "detached" });
  await q.reload();
  await q.locator(".notice").waitFor();
  checkQ();
  await q.close();
  const factor = p.locator("section.panel.form");
  await fill(factor, "password", user.secret);
  await button(factor, "设置验证器").click();
  await factor.locator(".qr").waitFor();
  await fill(factor, "otp", otp(await factor.locator(".seed").innerText()));
  await button(factor, "确认开启").click();
  await factor.locator(".codes").waitFor();
  const recovery = await factor.locator(".codes code").allTextContents();
  assert.equal(recovery.length, 8);
  await button(factor, "我已保存恢复码").click();
  await p.locator(".avatar").click();
  await button(p, "退出登录").click();
  await p.locator(".hero").waitFor();
  await login(p, user);
  await fill(p, "otp", recovery[0]);
  await submit(p);
  await p.locator(".preferences").waitFor();
  await p.goto(portal + "/account/security");
  await fill(factor, "password", user.secret);
  await fill(factor, "otp", recovery[1]);
  await button(factor, "关闭两步验证").click();
  await button(factor, "设置验证器").waitFor();
  const change = p.locator(".security>form");
  await fill(change, "password", user.secret);
  await fill(change, "next", password());
  await button(change, "修改密码").click();
  await p.waitForURL(portal + "/auth");
  await p.locator(".forgot").click();
  await fill(p, "email", user.email);
  await submit(p);
  await input(p, "code").waitFor();
  await fill(p, "code", await receipt(user.email, "reset"));
  user.secret = password();
  await fill(p, "next", user.secret);
  await submit(p);
  await p.waitForURL(portal + "/auth");
  await login(p, user);
  await p.locator(".preferences").waitFor();
  await p.goto(portal + "/account/security");
  await p.locator(".event").first().waitFor();
  assert((await p.locator(".event").count()) >= 10);
  check();
  console.log(
    "PASS signup, local verification, login, preferences, session eviction, TOTP and recovery, password and reset",
  );
  await p.goto(portal + "/products");
  const rows = await json("/products?lang=zh-CN");
  const first = rows.find((x) => x.prices.length > 1);
  await button(p, "12 个月").click();
  await p.locator(".scenes button").nth(1).click();
  assert((await p.locator(".offers .plan").count()) >= 1);
  await p.locator(".compare summary").click();
  await p.locator(".compare .labeled").first().waitFor();
  await p.locator(".plan .primary").first().click();
  await p.locator(".detail-grid").waitFor();
  assert(new URL(p.url()).searchParams.get("months") === "12");
  await p.locator(".term").first().click();
  await p.locator(".term[aria-pressed=true]:first-of-type").waitFor();
  assert.equal(
    await p.locator(".term").first().getAttribute("aria-pressed"),
    "true",
  );
  assert(
    first.prices.every(
      (x) => typeof x.minor === "string" && x.currency === "USD",
    ),
  );
  await p.locator(".lang-switch").click();
  await p.getByRole("searchbox").fill("English");
  await p.locator(".languages section button").click();
  await p.locator("html[lang=en]").waitFor({ state: "attached" });
  await p.reload();
  await p.locator(".detail-grid").waitFor();
  assert.equal(await p.locator("html").getAttribute("lang"), "en");
  await p.locator(".tools .icon").first().click();
  await p.locator("dialog.sheet").waitFor();
  await p.keyboard.press("Escape");
  await p.locator("dialog").waitFor({ state: "detached" });
  check();
  console.log(
    "PASS comparison, filters, cycle transfer, USD detail, locale persistence and keyboard sheet",
  );
  await p.goto(portal + "/");
  await p.locator("canvas[data-motion=orbit]").waitFor();
  const frame = () =>
    p.locator("canvas").evaluate((c) => c.toDataURL().slice(-100000));
  const f = await frame();
  await p.waitForTimeout(180);
  assert((await frame()) !== f);
  await p.mouse.wheel(0, 320);
  await p.waitForTimeout(130);
  assert.notEqual(
    await p
      .locator(".ambient")
      .evaluate((el) => getComputedStyle(el).transform),
    "matrix(1, 0, 0, 1, 0, 0)",
  );
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.locator("canvas[data-motion=static]").waitFor();
  const staticFrame = await frame();
  await p.waitForTimeout(150);
  assert(staticFrame === (await frame()));
  assert.equal(await p.evaluate(() => document.getAnimations().length), 0);
  for (const hub of await p.locator(".hubs button").all()) {
    await hub.click();
    assert.equal(await hub.getAttribute("aria-pressed"), "true");
  }
  assert.equal((await fetch(api + "/ready")).status, 200);
  check();
  console.log(
    "PASS canvas frame changes, parallax, live reduced-motion switch, six hubs and ready",
  );
} finally {
  await b.close();
}
