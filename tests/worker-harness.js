// Test-only mixin. No endpoint can accept SQL, a destination or a secret.
import { instrument, profile } from "./worker-observe.js";
export function faultHarness(base) {
  return class Lab extends base {
    constructor(ctx, env) {
      super(ctx, env);
      this.faults = new Set();
      this.calls = {};
      this.context = ctx;
      this.database = env.DB;
      this.meter = { read: 0, write: 0, alarm: 0, deleted: 0, max: 0 };
      instrument(this.monitor.state, this.meter);
      instrument(this.monitor.tickets, this.meter);
      for (const fn of [
        "record",
        "claim",
        "complete",
        "due",
        "flush",
        "prune",
        "incidents",
        "history",
        "archive",
        "incremental",
        "settle",
      ]) {
        const history = this.monitor.history[fn]
          ? this.monitor.history
          : this.monitor.leases;
        if (!history[fn]) continue;
        const original = history[fn].bind(history);
        history[fn] = async (...args) => {
          this.calls[fn] = (this.calls[fn] || 0) + 1;
          if (
            fn === "incremental" &&
            this.paused &&
            Object.hasOwn(args[0], this.paused.host) &&
            args[1] > this.paused.after
          )
            throw Error("local page interrupted");
          if (this.faults.has(fn) || this.faults.has("all"))
            throw Error("local D1 quota or storage full");
          const out = await original(...args);
          if (this.faults.delete("lost:" + fn))
            throw Error("lost acknowledgement");
          return out;
        };
      }
      const send = this.monitor.transport;
      this.monitor.transport = async (...args) => {
        const out = await send(...args);
        if (this.faults.delete("lost:" + args[0]))
          throw Error("receiver ACK unavailable");
        return out;
      };
    }
    async handle(req) {
      if (new URL(req.url).pathname === "/usage") {
        const v = await req.clone().json();
        if (v.lab) {
          if (v.lab === "profile")
            return Response.json(await profile(this.database));
          if (v.lab === "stats")
            return Response.json({
              ...this.meter,
              bytes: this.context.storage.sql.databaseSize,
            });
          if (v.lab === "reset")
            for (const k of Object.keys(this.meter)) this.meter[k] = 0;
          if (v.lab === "forceBudget") {
            const cfg = await this.monitor.state.host(v.host);
            cfg.stats.today = 2250;
            cfg.last -= 63;
            await this.context.storage.put("host:" + v.host, cfg);
          }
          if (v.lab === "forceOffline") {
            const current = await this.monitor.state.host(v.host);
            current.last -= 2000;
            await this.context.storage.put("host:" + v.host, current);
            await this.alarm();
          }
          if (v.lab === "status")
            return Response.json({
              calls: this.calls,
              depth: await this.monitor.state.queueSize(),
              retry: await this.monitor.state.archiveRetry(),
              cleanup: await this.monitor.state.lastCleanup(),
            });
          if (v.lab === "age") {
            const rows = await this.monitor.state.hosts();
            for (const [k, cfg] of rows) {
              for (const [n, f] of Object.entries(cfg.frames)) {
                delete cfg.frames[n];
                f.at -= 600;
                cfg.frames[f.at] = f;
              }
              await this.context.storage.put(k, cfg);
            }
          }
          if (v.lab === "set") {
            this.calls = {};
            this.faults = new Set(v.faults || []);
            this.paused = v.paused;
          }
          if (v.lab === "testLease") {
            let denied = false;
            try {
              await this.monitor.leases.claim("lab-legacy", "webhook", 1);
            } catch {
              denied = true;
            }
            return Response.json({ denied, calls: this.calls.claim });
          }
          if (v.lab === "expireSession") {
            const k = "access:session:expired-lab";
            await this.context.storage.put(k, { stamp: 3, until: 1 });
            await this.alarm();
            return Response.json({
              expired: !(await this.context.storage.get(k)),
            });
          }
          if (v.lab === "tick") {
            const batch = [
              [
                "test-fixture",
                {
                  host: "lab",
                  source: "host",
                  at: 300,
                  n: 2,
                  step: 300,
                  total: 3,
                  peak: 3,
                  bytes: 0,
                  failed: 0,
                },
              ],
            ];
            await this.context.storage.delete("cleanup");
            try {
              await this.monitor.flush({
                at: Math.floor(Date.now() / 1000),
                batch,
              });
            } catch {}
          }
          if (v.lab === "drain")
            await Promise.allSettled(
              Array.from({ length: 8 }, () => this.monitor.drain()),
            );
          if (v.lab === "past")
            await this.monitor.history.record(
              {
                id: crypto.randomUUID(),
                host: v.host,
                at: Math.floor(Date.now() / 1000) - 3600,
                generation: 0,
                muted: true,
              },
              1,
            );
          if (v.lab === "offline") await this.alarm();
          if (v.lab === "state") {
            const names = Array.from(
              (
                await this.context.storage.list({
                  prefix: "failure:" + v.host + ":",
                })
              ).keys(),
            );
            return Response.json({
              failures: names.length,
              events: (await this.context.storage.list({ prefix: "event:" }))
                .size,
            });
          }
          return Response.json(this.calls);
        }
      }
      return super.handle(req);
    }
  };
}
