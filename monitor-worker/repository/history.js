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
import { metrics as m, incidents as i, deliveries as d } from "./schema.js";
export class History {
  constructor(env) {
    this.db = drizzle(env.DB);
  }
  async history(hosts, { from, until, source, cursor }) {
    return this.db
      .select()
      .from(m)
      .where(
        and(
          inArray(m.host, hosts),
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

      .all();
  }
  async incidents(hosts) {
    // Keep the latest 200 per host with one bounded window query for the whole batch.
    const rows = await this.db.all(sql`SELECT payload FROM (
     SELECT data AS payload, row_number() OVER (PARTITION BY host ORDER BY at DESC, id DESC) AS rn
     FROM incidents WHERE ${inArray(i.host, hosts)}
   ) WHERE rn<=200 ORDER BY rn`);
    return rows.map((r) => JSON.parse(r.payload));
  }
  async record(event) {
    await this.db
      .insert(i)
      .values({
        id: event.id,
        host: event.host,
        at: event.at,
        data: JSON.stringify(event),
        delivered: Number(event.muted),
      })
      .onConflictDoNothing()
      .run();
  }
  async flush(samples) {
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
