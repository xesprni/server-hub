// Each channel leases its own delivery. A successful webhook is never replayed
// merely because the Telegram request failed. Receivers deduplicate by event id.
const now = () => Math.floor(Date.now() / 1000);
const loopback = /^http:\/\/127\.0\.0\.1:[0-9]+$/;
function targets(env, event) {
  const routes = env.RECIPIENTS ? JSON.parse(env.RECIPIENTS) : {};
  const recipient = Object.hasOwn(routes, event.recipient)
    ? routes[event.recipient]
    : {};
  const jobs = new Map();
  if (
    event.channels.includes("webhook") &&
    (recipient.webhook || env.WEBHOOK)
  ) {
    jobs.set("webhook", [recipient.webhook || env.WEBHOOK, event]);
  }
  if (event.channels.includes("telegram")) {
    const chat = recipient.chat || env.TELEGRAM_CHAT;
    // A test-only loopback endpoint cannot carry the production bot token.
    const local = env.TEST_TELEGRAM_ORIGIN;
    if (local) {
      if (!loopback.test(local)) throw Error("test endpoint must be loopback");
      jobs.set("telegram", [
        local + "/telegram",
        { chat_id: "lab", text: JSON.stringify(event) },
      ]);
    } else if (env.TELEGRAM_KEY && chat) {
      jobs.set("telegram", [
        "https://api.telegram.org/bot" + env.TELEGRAM_KEY + "/sendMessage",
        { chat_id: chat, text: JSON.stringify(event) },
      ]);
    }
  }
  return jobs;
}
export async function notify(db, env, event) {
  const jobs = targets(env, event);
  let all = true;
  for (const [channel, [address, payload]] of jobs) {
    const url = new URL(address);
    if (url.protocol !== "https:" && !loopback.test(url.origin)) {
      all = false;
      continue;
    }
    const at = now();
    const acquired = await db
      .prepare(
        `INSERT INTO notification_deliveries(id,channel,attempts,retry_at) VALUES(?,?,1,?)
   ON CONFLICT(id,channel) DO UPDATE SET attempts=attempts+1,retry_at=excluded.retry_at
   WHERE sent IS NULL AND retry_at<=? RETURNING attempts`,
      )
      .bind(event.id, channel, at + 15, at)
      .first();
    if (!acquired) {
      const prior = await db
        .prepare(
          "SELECT sent FROM notification_deliveries WHERE id=? AND channel=?",
        )
        .bind(event.id, channel)
        .first();
      if (!prior?.sent) all = false;
      continue;
    }
    let status = 0;
    try {
      const r = await fetch(url, {
        method: "POST",
        body: JSON.stringify(payload),
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": event.id,
        },
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      });
      status = r.status;
      if (channel === "telegram" && r.ok && (await r.json()).ok !== true)
        status = 502;
    } catch {
      status = 0;
    }
    const ok = status >= 200 && status < 300;
    await db
      .prepare(
        "UPDATE notification_deliveries SET status=?,sent=?,retry_at=? WHERE id=? AND channel=?",
      )
      .bind(
        status,
        ok ? now() : null,
        now() + Math.min(900, 2 ** Math.min(acquired.attempts, 10)),
        event.id,
        channel,
      )
      .run();
    if (!ok) all = false;
  }
  if (all)
    await db
      .prepare("UPDATE incidents SET delivered=1 WHERE id=?")
      .bind(event.id)
      .run();
}
export async function retry(db, env) {
  const due = await db
    .prepare(
      `SELECT data FROM incidents i WHERE delivered=0 AND
 (NOT EXISTS(SELECT 1 FROM notification_deliveries d WHERE d.id=i.id) OR EXISTS(
 SELECT 1 FROM notification_deliveries d WHERE d.id=i.id AND sent IS NULL AND retry_at<=?))
 ORDER BY at LIMIT 8`,
    )
    .bind(now())
    .all();
  for (const r of due.results) await notify(db, env, JSON.parse(r.data));
}
