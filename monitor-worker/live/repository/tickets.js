import { chunk } from "../../runtime/repository/batch.js";
export class Tickets {
  constructor(ctx) {
    this.store = ctx.storage;
  }
  async invalidate(events) {
    const keys = [
      ...new Set(events.map((e) => "access:" + e.kind + ":" + e.target)),
    ];
    if (!keys.length) return;
    const old = await this.store.get(keys),
      changes = {};
    for (const { kind, target, id } of events) {
      const key = "access:" + kind + ":" + target,
        prev = old.get(key);
      const stamp = Math.max(
        id,
        changes[key]?.stamp || 0,
        prev?.stamp ?? prev ?? 0,
      );
      changes[key] = {
        stamp,
        until: kind === "session" ? Math.floor(Date.now() / 1000) + 1800 : null,
      };
    }
    await this.store.put(changes);
  }
  async authorized(t) {
    const keys = ["host", "session", "actor", "role"]
      .filter((k) => t[k])
      .map((k) => "access:" + k + ":" + t[k]);
    for (const h of Object.keys(t.epochs || {})) keys.push("access:host:" + h);
    const states = await this.store.get(keys);
    return keys.every(
      (k) => (states.get(k)?.stamp ?? states.get(k) ?? 0) <= t.stamp,
    );
  }
  ticket(hash, value) {
    return this.store.put("ticket:" + hash, value);
  }
  async consume(hash) {
    const k = "ticket:" + hash,
      t = await this.store.get(k);
    return t && (await this.store.delete(k)) ? t : null;
  }
  async expireTickets(at) {
    const expired = [];
    for (const [k, t] of await this.store.list({ prefix: "ticket:" }))
      if (t.until < at) expired.push(k);
    for (const [k, t] of await this.store.list({ prefix: "access:session:" })) {
      if (typeof t === "number")
        await this.store.put(k, { stamp: t, until: at + 1800 });
      else if (t.until <= at) expired.push(k);
    }
    await chunk(this.store, expired);
  }
}
