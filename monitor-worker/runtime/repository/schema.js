import {
  sqliteTable,
  integer,
  text,
  real,
  primaryKey,
} from "drizzle-orm/sqlite-core";
export const metrics = sqliteTable(
  "metric_5m",
  {
    host: text().notNull(),
    source: text().notNull(),
    at: integer().notNull(),
    n: integer(),
    total: real(),
    peak: real(),
    bytes: integer(),
    failed: integer(),
    detail: text(),
  },
  (t) => [primaryKey({ columns: [t.host, t.source, t.at] })],
);
export const incidents = sqliteTable("incidents", {
  id: text().primaryKey(),
  host: text(),
  at: integer(),
  data: text(),
  delivered: integer(),
});
export const deliveries = sqliteTable(
  "notification_deliveries",
  {
    id: text().notNull(),
    channel: text().notNull(),
    attempts: integer(),
    retry_at: integer(),
    sent: integer(),
    status: integer(),
  },
  (t) => [primaryKey({ columns: [t.id, t.channel] })],
);

export const frames = sqliteTable(
  "metric_frames",
  {
    at: integer().notNull(),
    host: text().notNull(),
    generation: integer().notNull(),
    payload: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.at, t.host, t.generation] })],
);
export const feed = sqliteTable("incident_feed", {
  seq: integer().primaryKey({ autoIncrement: true }),
  id: text().notNull().unique(),
  host: text().notNull(),
  generation: integer().notNull(),
});
