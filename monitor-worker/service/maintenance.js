import { retry } from "../notifications.js";
import { drain } from "./events.js";

// Cleanup, hot delivery and archival are independent. A failed work item never
// acknowledges the corresponding immutable frame. Each row is safe to replay.
export async function maintenance(m, { at, batch = [], frames = [] }) {
  const { state, history } = m;
  const before = (await state.health()) || {};
  const errors = [];
  const attempt = async (name, action) => {
    try {
      await action();
    } catch {
      errors.push(name);
    }
  };
  m.live.defer(m.drain());
  if (((await state.lastCleanup()) || 0) < at) {
    const settings = await state.settings();
    await attempt("prune", async () => {
      await history.prune(
        at - 86400 * Number(settings?.retention || m.env.RETENTION_DAYS || 30),
      );
      await state.deferCleanup(at + 300);
    });
  }
  if (batch.length)
    await attempt("legacy", async () => {
      await history.flush(batch.map(([, row]) => row));
      await state.remove(batch.map(([key]) => key));
    });
  if (frames.length && (!before.retry || before.retry <= at))
    await attempt("flush", async () => {
      await history.flush(frames);
      await state.ackFrames(frames);
    });
  // Pre-upgrade work uses D1 leases. New events never depend on these leases.
  await attempt("feed", () => state.migrate(history));
  await attempt("old-events", () => drain(state, history, () => {}));
  m.live.defer(retry(history, m.env, m.transport));
  if (m.archiveFailed) {
    errors.push("incident-archive");
    m.archiveFailed = false;
  }
  if (errors.length) {
    const failures = Math.min(8, (before.failures || 0) + 1);
    await state.note({
      degraded: true,
      at,
      failures,
      errors,
      retry: at + Math.min(300, 2 ** failures),
    });
  } else if (before.degraded && (!before.retry || before.retry <= at))
    await state.note({ degraded: false, at });
}
