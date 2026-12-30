import { notify } from "../notifications.js";
import { time, core } from "../domain/metrics.js";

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
async function deliver(m, key, job) {
  const { event } = job;
  const current = await m.state.host(event.host);
  if (!current || event.generation !== current.generation) {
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
  try {
    await m.history.record(event, state, job.channels);
    stored = true;
  } catch {
    m.archiveFailed = true;
  }
  if (stored && job.done) {
    await m.state.finish(key, job);
    return;
  }
  // Lost receiver acknowledgements retry the original event. Lost database acknowledgements
  // only replay the archive. A prolonged outage consumes no repeated channel leases.
  job.attempt++;
  const retryAt = Math.min(
    ...channels.filter((c) => !c.sent).map((c) => c.retry_at),
  );
  const next = job.done
    ? time() + Math.min(3600, 2 ** Math.min(job.attempt, 12))
    : Number.isFinite(retryAt)
      ? retryAt
      : time() + 5;
  await m.state.finish(key, job, Math.max(time() + 1, next));
}
export async function runQueue(m) {
  const jobs = await m.state.ready(time());
  const work = async () => {
    while (jobs.length) {
      const [key, job] = jobs.shift();
      try {
        await deliver(m, key, job);
      } catch {
        console.warn("delivery checkpoint pending");
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, work));
  return jobs.length;
}
