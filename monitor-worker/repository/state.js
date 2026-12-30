// Durable Object storage is accessed here, including set-wise sample operations.
export class State {
  constructor(ctx) {
    this.store = ctx.storage;
  }
  settings() {
    return this.store.get("settings");
  }
  saveSettings(value) {
    return this.store.put("settings", value);
  }
  hosts() {
    return this.store.list({ prefix: "host:" });
  }
  host(name) {
    return this.store.get("host:" + name);
  }
  async configure(changes, at) {
    const existing = await this.store.get(changes.map((c) => "host:" + c.host));
    const versions = await this.store.get(
      changes.map((c) => "revision:" + c.host),
    );
    const revoked = [];
    const updates = {},
      remove = [];
    for (const value of changes) {
      const k = "host:" + value.host,
        prev = existing.get(k);
      const rev = "revision:" + value.host;
      if ((versions.get(rev) ?? -1) > (value.revision ?? 0)) continue;
      updates[rev] = value.revision ?? 0;
      if (!value.digest || (prev && prev.digest !== value.digest))
        revoked.push(value.host);
      if (!value.digest) {
        remove.push(k);
        continue;
      }
      updates[k] = {
        ...value,
        sources: prev?.digest === value.digest ? prev.sources || [] : [],
        last: prev?.digest === value.digest ? prev.last || at : at,
        seq: prev?.digest === value.digest ? prev.seq : 0,
      };
    }
    await this.store.transaction(async (tx) => {
      if (remove.length) await tx.delete(remove);
      if (Object.keys(updates).length) await tx.put(updates);
    });
    if (!(await this.store.getAlarm())) await this.schedule();
    return revoked;
  }
  async invalidate(events) {
    const all = {};
    for (const { id, kind, target } of events) {
      const key = "access:" + kind + ":" + target;
      all[key] = Math.max(id, all[key] || 0, (await this.store.get(key)) || 0);
    }
    if (Object.keys(all).length) await this.store.put(all);
  }
  async authorized(ticket) {
    const keys = ["host", "session", "actor", "role"]
      .filter((k) => ticket[k])
      .map((k) => "access:" + k + ":" + ticket[k]);
    const stamps = await this.store.get(keys);
    return keys.every((k) => (stamps.get(k) || 0) <= ticket.stamp);
  }
  async pending() {
    return this.store.list({ prefix: "event:", limit: 20 });
  }
  schedule() {
    return this.store.setAlarm(Date.now() + 15000);
  }
  ticket(hash, value) {
    return this.store.put("ticket:" + hash, value);
  }
  async consume(hash) {
    const k = "ticket:" + hash;
    const t = await this.store.get(k);
    return t && (await this.store.delete(k)) ? t : null;
  }
  async expireTickets(at) {
    const expired = Array.from(await this.store.list({ prefix: "ticket:" }))
      .filter(([, v]) => at > v.until)
      .map(([k]) => k);
    for (let i = 0; i < expired.length; i += 100)
      await this.store.delete(expired.slice(i, i + 100));
  }
  stats() {
    return this.store.get("stats");
  }
  async buckets(host, sources, at) {
    const key = (s) => "bucket:" + host + ":" + s + ":" + at;
    const batch = await this.store.get(sources.map(key));
    return { key, previous: (s) => batch.get(key(s)) };
  }
  saveSample(host, config, stats, values) {
    const batch = Object.keys(values).filter((k) => k.startsWith("event:"));
    if (batch.length) {
      const events = batch.map((k) => values[k]);
      for (const k of batch) delete values[k];
      values[batch[0]] = events;
    }
    return this.store.put({ ...values, ["host:" + host]: config, stats });
  }
  async expired(at, step) {
    return Array.from(await this.store.list({ prefix: "bucket:" }))
      .filter(([, b]) => b.at + (b.step || step) + 120 < at)
      .slice(0, 80);
  }
  remove(keys) {
    return this.store.delete(keys);
  }
  lastCleanup() {
    return this.store.get("cleanup");
  }
  deferCleanup(deadline) {
    return this.store.put("cleanup", deadline);
  }
  offline(hosts) {
    return this.store.get(hosts.map((h) => "failure:" + h + ":offline"));
  }
  async saveOffline(changes) {
    if (Object.keys(changes).length) await this.store.put(changes);
  }
  failures(host, sources) {
    return this.store.get(sources.map((s) => "failure:" + host + ":" + s));
  }
  async regions(source, entries) {
    const states = await this.store.get(
      entries.map(([id]) => "failure:" + id + ":" + source),
    );
    return entries.map(([id, cfg]) => [
      id,
      cfg,
      states.get("failure:" + id + ":" + source) || 0,
    ]);
  }
}
