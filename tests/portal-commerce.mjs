import assert from "node:assert/strict";
import {
  launch,
  portal,
  watch,
  json,
  register,
  password,
  button,
  fill,
  input,
  open,
  admin,
  site,
  call,
} from "./portal-browser.mjs";
const b = await launch();
async function save(p, action) {
  const drawer = p.getByRole("dialog");
  await fill(drawer, "reason", "Isolated UI verification");
  await button(drawer, action).click();
  await drawer.waitFor({ state: "detached" });
}
try {
  const adminPage = await open(b, admin, "/commerce/plans"),
    check = watch(adminPage);
  await adminPage.locator(".commerce-row").first().waitFor();
  assert.equal(await adminPage.locator(".nav-section").count(), 5);
  assert.equal(
    await adminPage
      .locator('.nav-rail nav a:not([href*="commerce/channels"])')
      .count(),
    13,
  );
  assert.equal(await adminPage.locator(".nav-rail nav a").count(), 14);
  const limited = await open(b, process.env.READER, "/commerce/plans");
  await limited.locator(".commerce-row").first().waitFor();
  assert.equal(await button(limited, "新增套餐").count(), 0);
  assert.equal(await button(limited, "站点品牌").count(), 0);
  await limited.goto(site + "/commerce/customers");
  await limited.locator(".commerce-row").first().waitFor();
  assert(!(await limited.locator(".commerce").innerText()).includes("@"));
  await limited.locator(".commerce-row").first().click();
  await limited.getByRole("dialog").getByText("安全记录").waitFor();
  assert.equal(await button(limited, "冻结并撤销会话").count(), 0);
  await limited.close();
  console.log("PASS console rail, read-only controls and customer masking");
  const p = await b.newPage({ locale: "zh-CN" }),
    clean = watch(p);
  await p.goto(portal + "/?lang=zh-CN");
  await p.locator(".stage").waitFor();
  const original = await json("/site-config?lang=zh-CN");
  const name = "Crest " + password().slice(0, 5);
  await button(adminPage, "站点品牌").click();
  await button(adminPage, "编辑品牌").click();
  const dialog = adminPage.getByRole("dialog");
  await fill(dialog, "name", name);
  await fill(dialog, "zh-CN", "山海之间");
  await save(adminPage, "提交复核");
  assert.equal((await json("/site-config")).revision, original.revision);
  const reviewer = await open(b, process.env.REVIEWER, "/commerce/plans");
  const review = reviewer.locator(".panel").filter({ hasText: name });
  await button(review, "复核发布").click();
  await save(reviewer, "确认发布");
  await p.reload();
  await p.locator(".wordmark").getByText(name).waitFor();
  assert.equal(await p.locator(".hero h1").innerText(), "山海之间");
  assert((await p.title()).includes(name));
  const old = reviewer
    .locator(".commerce-row")
    .filter({ hasText: "#" + original.revision + " · " });
  await button(old, "回滚").click();
  await save(reviewer, "确认回滚");
  await p.reload();
  await p.locator(".wordmark").getByText(original.name).waitFor();
  assert.equal(await p.locator(".hero h1").innerText(), original.slogan);
  await reviewer.close();
  console.log(
    "PASS separate draft, publication, live refresh and historical rollback",
  );
  const slug = "lab-" + password().slice(0, 8);
  await button(adminPage, "套餐货架").click();
  await button(adminPage, "新增套餐").click();
  for (const [k, v] of Object.entries({
    slug,
    quota_gb: 111,
    period_days: 30,
    mbps: 100,
    devices: 2,
    regions: "HKG, SIN",
    clients: "Mihomo",
    usd1: "4.56",
    usd12: "38.78",
  }))
    await fill(dialog, k, String(v));
  for (const tag of ["zh-CN", "zh-TW", "en"]) {
    await fill(dialog, tag + "-title", slug);
    await fill(dialog, tag + "-description", "Review " + tag);
  }
  const group = (await call("/commerce/products")).items[0].product.group_code;
  await input(dialog, "group").selectOption(group);
  await save(adminPage, "保存套餐");
  const row = adminPage.locator(".commerce-row").filter({ hasText: slug });
  await row.click();
  await button(dialog, "上架").click();
  await save(adminPage, "确认上架");
  await p.goto(portal + "/products/" + slug);
  await p.locator(".cost").getByText("$4.56", { exact: true }).waitFor();
  await row.click();
  await button(dialog, "编辑套餐").click();
  await fill(dialog, "usd1", "7.89");
  await save(adminPage, "保存并发布");
  await p.reload();
  await p.locator(".cost").getByText("$7.89", { exact: true }).waitFor();
  await row.click();
  await button(dialog, "下架").click();
  await save(adminPage, "确认下架");
  await row.click();
  await button(dialog, "删除").click();
  await save(adminPage, "确认删除");
  await row.waitFor({ state: "detached" });
  console.log(
    "PASS real product create, two SKU periods, publish, live price, hide and remove",
  );
  const user = await register(p);
  await adminPage.goto(site + "/commerce/customers");
  const customer = adminPage
    .locator(".commerce-row")
    .filter({ hasText: user.email });
  await customer.click();
  await button(dialog, "冻结并撤销会话").click();
  await save(adminPage, "确认 · 冻结并撤销会话");
  await p.reload();
  await p.locator(".notice").waitFor();
  await customer.click();
  await button(dialog, "解冻客户").click();
  await save(adminPage, "确认 · 解冻客户");
  await p.reload();
  await p.locator(".notice").waitFor();
  assert.equal(await p.locator(".preferences").count(), 0);
  clean();
  check();
  console.log(
    "PASS customer freeze revokes browser login, unfreeze does not restore old cookies",
  );
} finally {
  await b.close();
}
