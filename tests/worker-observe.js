// Only imported by the disposable loopback entry. Counts logical KV keys, not invoice rows.
export function instrument(state, count) {
  const actual = state.store;
  state.store = new Proxy(actual, {
    get(target, op) {
      const f = target[op];
      if (typeof f !== "function") return f;
      if (op === "transaction")
        return async (fn) =>
          f.call(target, async (tx) => {
            const wrapped = { store: tx };
            instrument(wrapped, count);
            return fn(wrapped.store);
          });
      return async (...args) => {
        const v = await f.apply(target, args);
        if (op === "get" || op === "list") {
          count.read += v instanceof Map ? v.size : 1;
        }
        if (op === "put") {
          const written = args.length === 2 ? 1 : Object.keys(args[0]).length;
          count.write += written;
          count.max = Math.max(count.max, written);
        }
        if (op === "delete")
          count.deleted += typeof v === "number" ? v : Number(v);
        if (op === "setAlarm") count.alarm++;
        return v;
      };
    },
  });
}
export async function profile(db) {
  const result = {};
  const run = async (q) => {
    const r = await db.prepare(q).run();
    return {
      read: r.meta.rows_read ?? null,
      write: r.meta.rows_written ?? null,
      bytes: r.meta.size_after ?? null,
      changes: r.meta.changes,
    };
  };
  for (const [name, suffix, index] of [
    ["old", "", true],
    ["compact", " WITHOUT ROWID", true],
    ["packed", "", false],
  ]) {
    const table = "lab_" + name;
    try {
      await run(
        "CREATE TABLE IF NOT EXISTS " +
          table +
          "(host TEXT, at INTEGER,data TEXT, PRIMARY KEY(at,host))" +
          suffix,
      );
      if (index)
        await run(
          "CREATE INDEX IF NOT EXISTS " +
            table +
            "_time ON " +
            table +
            "(host,at)",
        );
      const wr = await db.prepare("PRAGMA table_list").all();
      const flags = wr.results.find((x) => x.name === table);
      const specs = await db.prepare("PRAGMA index_list(" + table + ")").all();
      const insert = await run(
        "WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<60) INSERT INTO " +
          table +
          " SELECT 'test',n,'a' FROM seq",
      );
      const scan = await run(
        "SELECT * FROM " + table + " WHERE at>=10 AND at<20",
      );
      const update = await run("UPDATE " + table + " SET data='b'");
      const del = await run("DELETE FROM " + table + " WHERE host='test'");
      result[name] = {
        withoutRowId: flags?.wr,
        indexes: specs.results.length,
        insert,
        update,
        scan,
        del,
      };
    } catch {
      result[name] = { error: "DDL or PRAGMA unavailable" };
    }
  }
  return result;
}
