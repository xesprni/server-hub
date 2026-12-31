// Legacy notifications share the incident table with feed backfill.
import { drizzle } from "drizzle-orm/d1";
import { and, eq, exists, isNull, lte, notExists, or, sql } from "drizzle-orm";
import {
  incidents as i,
  deliveries as d,
} from "../../runtime/repository/schema.js";
export class Leases {
  constructor(env) {
    this.db = drizzle(env.DB);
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
