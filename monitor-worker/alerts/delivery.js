import { notify } from "./notifications.js";
import { time, core } from "../runtime/clock.js";

// Channel leases belong to the same durable job as the incident, independent of D1.
export class Delivery {
  constructor(state, key, job) {
    this.state = state;
    this.key = key;
    this.job = job;
  }
  save() {
    return this.state.persist(this.key, this.job);
  }
  async claim(id, channel, at) {
    const item = this.job.channels[channel] ?? { attempts: 0 };
    if (item.sent || item.retry_at > at) return null;
    item.retry_at = at + 15;
    item.attempts++;
    this.job.channels[channel] = item;
    await this.save();
    return { attempts: item.attempts };
  }
  async sent(id, channel) {
    return !!this.job.channels[channel]?.sent;
  }
  async settle(id, channel, attempts, status, sent, deadline) {
    if (this.job.channels[channel]?.attempts !== attempts) return;
    this.job.channels[channel] = { attempts, status, sent, retry_at: deadline };
    await this.save();
  }
  async complete() {
    this.job.done = true;
  }
}
async function deliver(m, key, job, gate, cold = false) {
  const { event } = job;
  const current = await m.state.host(event.host);
  if (!cold && (!current || event.generation !== current.generation)) {
    job.done = true;
    job.retired = true;
  }
  if (event.muted) job.done = true;
  const lease = new Delivery(m.state, key, job);
  if (!job.done)
    await notify(lease, m.env, event, m.transport, core.delivery_status);
  const channels = Object.values(job.channels);
  const state = job.retired
    ? -3
    : !job.done
      ? -2
      : channels.some((c) => c.sent === -1)
        ? -1
        : 1;
  let stored = false;
  if (!gate.closed)
    try {
      await m.history.record(event, state, job.channels);
      stored = true;
    } catch {
      gate.closed = gate.failed = true;
    }
  if (job.done) {
    if (stored) await m.state.finish(key, job);
    else if (!cold) await m.state.hold(key, job);
    return;
  }
  // Lost receiver acknowledgements retry the original event. Lost database acknowledgements
  // only replay the archive. A prolonged outage consumes no repeated channel leases.
  job.attempt++;
  const retryAt = Math.min(
    ...channels.filter((c) => !c.sent).map((c) => c.retry_at),
  );
  const next = Number.isFinite(retryAt) ? retryAt : time() + 5;
  await m.state.finish(key, job, Math.max(time() + 1, next));
}
export async function runQueue(m) {
  const at = time(),
    prev = await m.state.archiveRetry();
  const gate = { closed: prev?.retry > at, failed: false };
  const process = async (jobs, cold) => {
    // A single target's initial deliveries preserve failure / recovery order.
    // Independent targets can still send in parallel. Retries retain their own deadlines.
    const groups = new Map();
    for (const entry of jobs) {
      const source = entry[1].event.source;
      if (!groups.has(source)) groups.set(source, []);
      groups.get(source).push(entry);
    }
    const pending = Array.from(groups.values());
    const work = async () => {
      while (pending.length && (!cold || !gate.closed)) {
        for (const [key, job] of pending.shift()) {
          if (cold && gate.closed) break;
          try {
            await deliver(m, key, job, gate, cold);
          } catch {
            console.warn("delivery checkpoint pending");
          }
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, work));
  };
  // Channel attempts always run first. Failed cold archive probes never
  // reschedule every settled item, even across a long D1 outage.
  await process(await m.state.ready(at), false);
  if (!gate.closed) await process(await m.state.archives(), true);
  if (gate.failed) {
    const failures = Math.min(9, (prev?.failures || 0) + 1);
    await m.state.deferArchive({
      failures,
      retry: time() + Math.min(300, 2 ** failures),
    });
  } else if (!gate.closed && prev?.failures)
    await m.state.deferArchive({ failures: 0, retry: 0 });
}

export function drain(m) {
  if (m.draining) {
    m.more = true;
    return m.draining;
  }
  m.draining = (async () => {
    let left = 4;
    try {
      do {
        m.more = false;
        await runQueue(m);
      } while (m.more && --left > 0);
    } finally {
      m.draining = null;
    }
  })();
  return m.draining;
}
