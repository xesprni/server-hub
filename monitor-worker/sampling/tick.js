import { decide } from "./checkpoint.js";
import { time } from "../runtime/clock.js";
import { renewal } from "../alerts/expiry.js";
export async function tick({ state, tickets, live }) {
  await state.schedule();
  const at = time(),
    hosts = await state.hosts(),
    all = Array.from(hosts.values());
  live.invalidate([], at);
  const frames = [];
  for (const [key, raw] of hosts) {
    const host = key.slice(5),
      cfg = raw.packed ? raw : await state.host(host, true);
    if (
      at - cfg.last > (cfg.rules?.offline || 180) &&
      !cfg.failures?.offline?.active
    ) {
      const { events } = decide(
        host,
        cfg,
        all,
        [{ source: "offline", ok: false }],
        at,
      );
      await state.saveSample(host, cfg, cfg.stats || {}, events);
    }
    const reminder = renewal(cfg, at);
    if (reminder)
      await state.saveSample(host, cfg, cfg.stats || {}, [reminder]);
    for (const f of Object.values(cfg.frames || {}))
      if (f.at + f.step + 120 < at) frames.push(f);
  }
  await tickets.expireTickets(at);
  return {
    at,
    frames: frames.sort((a, b) => a.at - b.at).slice(0, 30),
    batch: await state.legacyFrames(at),
  };
}
