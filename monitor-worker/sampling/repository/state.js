// A single checkpoint per host sample. Alert work is committed in the same multi-key write.
const queueKey = (at, id) =>
  "outbox:" + String(at).padStart(12, "0") + ":" + id;
import { chunk } from "../../runtime/repository/batch.js";
export class State {
  constructor(ctx) {
    this.store = ctx.storage;
    this.gate = (fn) => ctx.blockConcurrencyWhile(fn);
  }
  settings() {
    return this.store.get("settings");
  }
  saveSettings(v) {
    return this.store.put("settings", v);
  }
  hosts() {
    return this.store.list({ prefix: "host:" });
  }
  async host(id, upgrade = false) {
    const cfg = await this.store.get("host:" + id);
    if (upgrade && cfg && !cfg.packed) await this.upgrade(id, cfg);
    return cfg;
  }
  async upgrade(id, cfg) {
    // Import the old latches only for an unchanged identity. Legacy buckets have their own drain.
    const prefix = "failure:" + id + ":";
    const old = await this.store.list({ prefix });
    cfg.failures = Object.fromEntries(
      Array.from(old, ([key, v]) => [key.slice(prefix.length), v]),
    );
    cfg.generation ??= 0;
    cfg.packed = true;
    cfg.frames = {};
    cfg.seen = Object.fromEntries(
      (cfg.sources || []).map((k) => [k, cfg.last]),
    );
    await this.store.put("host:" + id, cfg);
    await chunk(this.store, Array.from(old.keys()));
  }
  async configure(changes, at, limit) {
    const revoked = [];
    const ok = await this.store.transaction(async (tx) => {
      const fleet = new Set((await tx.list({ prefix: "host:" })).keys());
      const previousSize = fleet.size;
      for (const value of changes) {
        const current = (await tx.get("revision:" + value.host)) ?? -1;
        if (value.revision != null && value.revision <= current) continue;
        if (value.digest) fleet.add("host:" + value.host);
        else fleet.delete("host:" + value.host);
      }
      if (fleet.size > limit && fleet.size > previousSize) return false;
      for (const value of changes) {
        const key = "host:" + value.host,
          stamp = "revision:" + value.host;
        const previous = await tx.get(key),
          revision = (await tx.get(stamp)) ?? -1;
        const next = value.revision ?? revision + 1;
        if (next <= revision) continue;
        const same =
          previous &&
          previous.digest === value.digest &&
          !previous.retired &&
          (value.generation == null ||
            (previous.generation ?? 0) === value.generation);
        if (!same) {
          revoked.push(value.host);
          for (const label of ["failure", "bucket"]) {
            const prefix = label + ":" + value.host + ":";
            await chunk(tx, Array.from((await tx.list({ prefix })).keys()));
          }
        }
        await tx.put(stamp, next);
        if (!value.digest) {
          await tx.delete(key);
          continue;
        }
        const generation =
          value.generation ?? (same ? (previous.generation ?? 0) : next);
        const init = same
          ? previous
          : {
              seq: 0,
              last: at,
              sources: [],
              seen: {},
              failures: {},
              frames: {},
              packed: true,
            };
        const cfg = {
          ...value,
          host: value.host,
          revision: next,
          generation,
          packed: init.packed,
          seq: init.seq,
          last: init.last,
          frames: init.frames || {},
          failures: init.failures || {},
          sources: init.sources || [],
          seen: init.seen || {},
          stats: init.stats || {},
          latest: init.latest,
          counters: init.counters,
          days: init.days,
          reminded: init.reminded,
        };
        await tx.put(key, cfg);
      }
      await tx.put("fleetSize", fleet.size);
      return true;
    });
    if (!ok) return null;
    if (!(await this.store.getAlarm())) await this.schedule();
    return revoked;
  }
  fleetSize() {
    return this.store.get("fleetSize").then((n) => n || 30);
  }
  schedule() {
    return this.store.setAlarm(Date.now() + 15000);
  }
  async saveSample(host, cfg, stats, events, related = []) {
    const writes = { ["host:" + host]: { ...cfg, stats } };
    for (const [peer, value] of related) writes["host:" + peer] = value;
    if (events.length) {
      // Same-second UUID order can put a recovery before its initial alert.
      // The DO ingress gate serializes this read with the next checkpoint.
      const meta = await this.store.get(["queued", "notificationSequence"]);
      const size = meta.get("queued") || 0;
      if (size + events.length > 2048) return false;
      let sequence = meta.get("notificationSequence") || 0;
      for (const event of events) {
        const ordered = String(++sequence).padStart(16, "0") + ":" + event.id;
        writes[queueKey(event.at, ordered)] = {
          event,
          channels: {},
          attempt: 0,
        };
      }
      writes.notificationSequence = sequence;
      writes.queued = size + events.length;
    }
    const keys = Object.keys(writes);
    if (keys.length <= 100) await this.store.put(writes);
    else
      await this.store.transaction(async (tx) => {
        for (let i = 0; i < keys.length; i += 100)
          await tx.put(
            Object.fromEntries(
              keys.slice(i, i + 100).map((k) => [k, writes[k]]),
            ),
          );
      });
    return true;
  }
  async ready(at) {
    const batch = await this.store.list({ prefix: "outbox:", limit: 8 });
    return Array.from(batch).filter(([k]) => k <= queueKey(at, "~"));
  }
  async pending() {
    return this.store.list({ prefix: "event:", limit: 8 });
  }
  async legacyFrames(at) {
    return Array.from(await this.store.list({ prefix: "bucket:", limit: 96 }))
      .filter(([, b]) => b.at + (b.step || 300) + 120 < at)
      .slice(0, 60);
  }
  remove(keys) {
    return this.store.delete(keys);
  }
  persist(key, job) {
    return this.store.put(key, job);
  }
  archiveRetry() {
    return this.store.get("archiveRetry");
  }
  deferArchive(status) {
    return this.store.put("archiveRetry", status);
  }
  async archives() {
    return Array.from(await this.store.list({ prefix: "archive:", limit: 8 }));
  }
  async hold(key, job) {
    return this.gate(() =>
      this.store.transaction(async (tx) => {
        if (!(await tx.get(key))) return;
        await tx.put("archive:" + job.event.id, job);
        await tx.delete(key);
      }),
    );
  }
  async finish(key, job, when) {
    // Queue depth is shared with the synchronous ingress and updated under the same gate.
    return this.gate(async () => {
      await this.store.transaction(async (tx) => {
        if (!(await tx.get(key))) return;
        if (when) await tx.put(queueKey(when, job.event.id), job);
        else
          await tx.put(
            "queued",
            Math.max(0, ((await tx.get("queued")) || 1) - 1),
          );
        await tx.delete(key);
      });
    });
  }
  async ackFrames(frames) {
    await this.gate(async () => {
      const updates = {};
      for (const f of frames) {
        const k = "host:" + f.host;
        const cfg = updates[k] || (await this.store.get(k));
        if (!cfg || cfg.generation !== f.generation || !cfg.frames?.[f.at])
          continue;
        delete cfg.frames[f.at];
        updates[k] = cfg;
      }
      if (Object.keys(updates).length) await this.store.put(updates);
    });
  }
  health() {
    return this.store.get("health");
  }
  note(value) {
    return this.store.put("health", value);
  }
  queueSize() {
    return this.store.get("queued").then((n) => n || 0);
  }
  lastCleanup() {
    return this.store.get("cleanup");
  }
  deferCleanup(at) {
    return this.store.put("cleanup", at);
  }
  async migrate(history) {
    const prev = await this.store.get("legacyEpochCursor");
    if (prev === "done") return;
    const id = await history.backfill(prev ?? 0);
    await this.store.put("legacyEpochCursor", id ?? "done");
  }
}
