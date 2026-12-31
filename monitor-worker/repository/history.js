import { drizzle } from "drizzle-orm/d1";
import {
  and,
  eq,
  inArray,
  lt,
  gte,
  lte,
  isNull,
  or,
  exists,
  notExists,
  sql,
} from "drizzle-orm";
import {
  metrics as m,
  incidents as i,
  deliveries as d,
  frames as f,
  feed as j,
} from "./schema.js";
export class History {
  constructor(env) {
    this.db = drizzle(env.DB);
  }
  async history(hosts, { from, until, source, cursor }, epochs = {}) {
    const legacyHosts = hosts.filter((h) => !epochs[h]);
    const legacy = legacyHosts.length
      ? await this.db
          .select()
          .from(m)
          .where(
            and(
              inArray(m.host, legacyHosts),
              gte(m.at, from),
              cursor
                ? sql`(${m.at},${m.host},${m.source})>(${cursor.at},${cursor.host},${cursor.source})`
                : undefined,
              lt(m.at, until),
              source ? eq(m.source, source) : undefined,
            ),
          )
          .orderBy(m.at, m.host, m.source)
          .limit(1000)
          .all()
      : [];
    const rows = await this.db
      .all(sql`SELECT f.host,f.at,f.generation,s.key AS source,s.value AS value
   FROM metric_frames f JOIN json_each(f.payload) AS s
   WHERE f.at>=${Math.max(from, cursor?.at ?? from)} AND f.at<${until}
   AND f.host IN (SELECT key FROM json_each(${JSON.stringify(epochs)}))
   AND f.generation=(SELECT value FROM json_each(${JSON.stringify(epochs)}) WHERE key=f.host)
   AND (f.at,f.host,s.key)>(${cursor?.at ?? -1},${cursor?.host ?? ""},${cursor?.source ?? ""})
   AND (${source ?? null} IS NULL OR s.key=${source ?? null})
   ORDER BY f.at,f.host,s.key LIMIT 1000`);
    const data = new Map();
    for (const v of legacy)
      data.set([v.at, v.host, v.source].join(":"), { ...v, generation: 0 });
    for (const r of rows) {
      const b = JSON.parse(r.value);
      data.set([r.at, r.host, r.source].join(":"), {
        ...b,
        at: r.at,
        host: r.host,
        generation: r.generation,
        source: r.source,
        detail: JSON.stringify({
          ...b.detail,
          gauges: b.gauges,
          minimum: b.minimum,
          maxLoss: b.maxLoss,
          outageWindows: b.outages ? 1 : 0,
          ...(b.attempts
            ? { attempts: b.attempts, loss: b.lost / b.attempts }
            : {}),
          valid: b.valid ?? b.n,
          window: b.step,
        }),
      });
    }
    const cmp = (a, b) => (a === b ? 0 : a < b ? -1 : 1);
    return Array.from(data.values())
      .sort(
        (a, b) => a.at - b.at || cmp(a.host, b.host) || cmp(a.source, b.source),
      )
      .slice(0, 1000);
  }
  async incidents(hosts, epochs = {}) {
    const rows = await this.db
      .select({ data: i.data })
      .from(i)
      .where(inArray(i.host, hosts))
      .orderBy(sql`${i.at} DESC`, sql`${i.id} DESC`)
      .limit(200);
    return rows
      .map((r) => JSON.parse(r.data))
      .filter((e) => (e.generation ?? 0) === (epochs[e.host] ?? 0));
  }
  async incremental(epochs, after) {
    const rows = await this.db
      .all(sql`SELECT j.seq,j.generation,j.host,i.data FROM json_each(${JSON.stringify(epochs)}) wanted
     JOIN incident_feed j ON j.host=wanted.key AND j.generation=wanted.value AND j.seq>${after}
     JOIN incidents i ON i.id=j.id ORDER BY j.seq LIMIT 200`);
    const invalid = [],
      events = [];
    for (const row of rows) {
      let e;
      try {
        e = JSON.parse(row.data);
      } catch {
        invalid.push(row.host);
        continue;
      }
      if (e?.host !== row.host || (e.generation ?? 0) !== row.generation) {
        invalid.push(row.host);
        continue;
      }
      events.push({ ...e, generation: row.generation });
    }
    return {
      cursor: rows.at(-1)?.seq ?? after,
      more: rows.length === 200,
      events,
      invalid,
    };
  }
  async backfill(cursor) {
    // Historical rows may be out of chronological order. The append-only sequence is independent of event time.
    const rows = await this.db.all(
      sql`SELECT rowid AS n,id,host,coalesce(json_extract(data,'$.generation'),0) AS generation FROM incidents WHERE rowid>${cursor} ORDER BY rowid LIMIT 24`,
    );
    if (rows.length)
      await this.db.batch([
        // Re-append mislabelled records at a fresh sequence. Updating a consumed
        // sequence in place would strand the event behind a committed cursor.
        this.db.delete(j).where(
          and(
            inArray(
              j.id,
              rows.map((r) => r.id),
            ),
            sql`id IN (SELECT key FROM json_each(${JSON.stringify(Object.fromEntries(rows.map((r) => [r.id, r.generation])))}) WHERE value <> incident_feed.generation)`,
          ),
        ),
        this.db
          .insert(j)
          .values(
            rows.map(({ id, host, generation }) => ({ id, host, generation })),
          )
          .onConflictDoNothing(),
      ]);
    return rows.length < 24 ? null : rows.at(-1).n;
  }
  async record(event, status = Number(event.muted), channels = {}) {
    const ops = [
      this.db
        .insert(i)
        .values({
          id: event.id,
          host: event.host,
          at: event.at,
          data: JSON.stringify(event),
          delivered: status,
        })
        .onConflictDoUpdate({
          target: i.id,
          set: { delivered: status },
          setWhere: eq(i.delivered, -2),
        }),
      this.db
        .insert(j)
        .values({
          id: event.id,
          host: event.host,
          generation: event.generation ?? 0,
        })
        .onConflictDoNothing(),
    ];
    for (const [channel, item] of Object.entries(channels)) {
      const row = {
        attempts: item.attempts,
        retry_at: item.retry_at,
        status: item.status,
        sent: item.sent ?? null,
      };
      ops.push(
        this.db
          .insert(d)
          .values({ id: event.id, channel, ...row })
          .onConflictDoUpdate({
            target: [d.id, d.channel],
            set: row,
            setWhere: isNull(d.sent),
          }),
      );
    }
    await this.db.batch(ops);
  }
  async flush(samples) {
    const windows = samples.filter((s) => s.values);
    if (windows.length)
      for (let start = 0; start < windows.length; start += 20) {
        await this.db
          .insert(f)
          .values(
            windows.slice(start, start + 20).map((x) => ({
              at: x.at,
              host: x.host,
              generation: x.generation,
              payload: JSON.stringify(x.values),
            })),
          )
          .onConflictDoUpdate({
            target: [f.at, f.host, f.generation],
            set: { payload: sql`excluded.payload` },
          })
          .run();
      }
    samples = samples.filter((s) => !s.values);

    const writes = [];
    // Nine bindings per row. Stay within D1's statement binding budget.
    for (let start = 0; start < samples.length; start += 10) {
      const entries = samples
        .slice(start, start + 10)
        .map(
          ({
            host,
            source,
            at,
            n,
            total,
            peak,
            bytes,
            failed,
            step,
            valid,
            detail,
          }) => ({
            host,
            source,
            at,
            n,
            total,
            peak,
            bytes,
            failed,
            detail: JSON.stringify({
              ...detail,
              window: step,
              valid: valid ?? n,
            }),
          }),
        );
      writes.push(
        this.db
          .insert(m)
          .values(entries)
          .onConflictDoUpdate({
            target: [m.host, m.source, m.at],
            set: {
              n: sql`excluded.n`,
              total: sql`excluded.total`,
              peak: sql`excluded.peak`,
              bytes: sql`excluded.bytes`,
              failed: sql`excluded.failed`,
              detail: sql`excluded.detail`,
            },
          }),
      );
    }
    if (writes.length) await this.db.batch(writes);
  }
  async prune(before) {
    await this.db.batch([
      this.db
        .delete(j)
        .where(
          sql`id IN(SELECT id FROM incidents WHERE at<${before} ORDER BY at,id LIMIT 500)`,
        ),
      this.db
        .delete(f)
        .where(
          sql`rowid IN(SELECT rowid FROM metric_frames WHERE at<${before} ORDER BY at LIMIT 500)`,
        ),
      this.db
        .delete(d)
        .where(
          sql`id IN(SELECT id FROM incidents WHERE at<${before} ORDER BY at,id LIMIT 500)`,
        ),
      this.db
        .delete(i)
        .where(
          sql`id IN(SELECT id FROM incidents WHERE at<${before} ORDER BY at,id LIMIT 500)`,
        ),
    ]);
    // D1 does not provide a portable DELETE LIMIT. Keep each cleanup bounded.
    await this.db.run(
      sql`DELETE FROM metric_5m WHERE rowid IN (SELECT rowid FROM metric_5m WHERE at<${before} LIMIT 500)`,
    );
  }
  async claim(id, channel, now) {
    const [claim] = await this.db
      .insert(d)
      .values({ id, channel, attempts: 1, retry_at: now + 15 })
      .onConflictDoUpdate({
        target: [d.id, d.channel],
        set: { attempts: sql`${d.attempts}+1`, retry_at: now + 15 },
        setWhere: and(isNull(d.sent), lte(d.retry_at, now)),
      })
      .returning({ attempts: d.attempts });
    return claim;
  }
  async sent(id, channel) {
    return !!(
      await this.db
        .select({ sent: d.sent })
        .from(d)
        .where(and(eq(d.id, id), eq(d.channel, channel)))
        .get()
    )?.sent;
  }
  async settle(id, channel, attempts, status, sent, deadline) {
    await this.db
      .update(d)
      .set({ status, sent, retry_at: deadline })
      .where(
        and(eq(d.id, id), eq(d.channel, channel), eq(d.attempts, attempts)),
      )
      .run();
  }
  async complete(id) {
    await this.db
      .update(i)
      .set({
        delivered: sql`CASE WHEN EXISTS (SELECT 1 FROM notification_deliveries WHERE id=incidents.id AND sent=-1) THEN -1 ELSE 1 END`,
      })
      .where(eq(i.id, id))
      .run();
  }
  async due(now) {
    const ids = this.db.select({ id: d.id }).from(d).where(eq(d.id, i.id));
    const due = this.db
      .select({ id: d.id })
      .from(d)
      .where(and(eq(d.id, i.id), isNull(d.sent), lte(d.retry_at, now)));
    const pending = () =>
      this.db
        .select({ id: i.id, data: i.data })
        .from(i)
        .where(
          and(
            eq(i.delivered, 0),
            or(
              notExists(ids),
              exists(due),
              notExists(
                this.db
                  .select({ id: d.id })
                  .from(d)
                  .where(and(eq(d.id, i.id), isNull(d.sent))),
              ),
            ),
          ),
        );
    // Reserve half the batch for the oldest, so persistent errors cannot starve
    // first retries or be starved themselves by new arrivals.
    const [oldest, fresh] = await Promise.all([
      pending().orderBy(i.at, i.id).limit(4),
      pending()
        .orderBy(
          sql`coalesce((SELECT min(attempts) FROM notification_deliveries WHERE id=incidents.id AND sent IS NULL),0)`,
          sql`${i.at} DESC`,
        )
        .limit(8),
    ]);
    return Array.from(
      new Map([...oldest, ...fresh].map((row) => [row.id, row])).values(),
    )
      .slice(0, 8)
      .map((row) => JSON.parse(row.data));
  }
}
