// Exactly one durable transition with each failure latch. D1 consumes stable ids at least once.
export const enqueue = (values, event) => {
  values["event:" + event.id] = event;
};
export async function drain(state, history, send) {
  for (const [key, event] of await state.pending()) {
    const batch = Array.isArray(event) ? event : [event];
    for (const entry of batch) await history.record(entry);
    await state.remove([key]);
    for (const entry of batch) if (!entry.muted) send(entry);
  }
}
