// Every channel has a separate durable claim. A crash may replay one idempotency key.
const now = () => Math.floor(Date.now() / 1000);
const http = async (channel, address, payload, id) => {
  let url;
  try {
    url = new URL(address);
  } catch {
    return -1;
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/i.test(url.hostname)
  )
    return -1;
  const r = await fetch(url, {
    method: "POST",
    body: JSON.stringify(payload),
    headers: { "Content-Type": "application/json", "Idempotency-Key": id },
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  });
  if (channel === "telegram" && r.ok && (await r.json()).ok !== true)
    return 502;
  return r.status;
};
function targets(env, event) {
  let routes;
  try {
    routes = JSON.parse(env.RECIPIENTS || "{}");
    if (!routes || Array.isArray(routes) || typeof routes !== "object")
      throw Error();
  } catch {
    return [["configuration", null, null]];
  }
  const recipient = Object.hasOwn(routes, event.recipient)
    ? routes[event.recipient] || {}
    : {};
  const jobs = [];
  if (event.channels.includes("webhook") && (recipient.webhook || env.WEBHOOK))
    jobs.push(["webhook", recipient.webhook || env.WEBHOOK, event]);
  const chat = recipient.chat || env.TELEGRAM_CHAT;
  if (event.channels.includes("telegram") && env.TELEGRAM_KEY && chat)
    jobs.push([
      "telegram",
      "https://api.telegram.org/bot" + env.TELEGRAM_KEY + "/sendMessage",
      { chat_id: chat, text: JSON.stringify(event) },
    ]);
  return jobs;
}
export async function notify(
  db,
  env,
  event,
  send = http,
  decide = (status, n, max) =>
    status >= 200 && status < 300 ? 1 : status === -1 || n >= max ? -1 : 0,
) {
  const jobs = targets(env, event);
  let complete = true;
  const max = Math.min(
    20,
    Math.max(1, Number.parseInt(env.MAX_ATTEMPTS, 10) || 8),
  );
  for (const [channel, address, payload] of jobs) {
    const acquired = await db.claim(event.id, channel, now());
    if (!acquired) {
      if (!(await db.sent(event.id, channel))) complete = false;
      continue;
    }
    let status = 0;
    try {
      status = address ? await send(channel, address, payload, event.id) : -1;
    } catch {}
    const result = decide(status, acquired.attempts, max),
      ok = result === 1,
      dead = result === -1;
    await db.settle(
      event.id,
      channel,
      acquired.attempts,
      status,
      ok ? now() : dead ? -1 : null,
      now() + Math.min(900, 2 ** acquired.attempts),
    );
    if (!ok && !dead) complete = false;
  }
  if (complete) await db.complete(event.id);
}
export async function retry(db, env, send) {
  const queue = await db.due(now());
  const worker = async () => {
    while (queue.length) {
      const event = queue.shift();
      try {
        await notify(db, env, event, send);
      } catch {
        console.warn("channel settlement pending");
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
}
