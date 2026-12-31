import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { isSnapshot } from "../frames";
import { monitoring } from "../api";
import { useSocket } from "../useSocket";
import type { RecordItem } from "../../models";
import type { Snapshot } from "../../telemetry";
// Merge a burst before committing to the grid. No per-card subscriptions.
export function useFleetFeed(
  identity: string,
  update: Dispatch<SetStateAction<RecordItem[]>>,
  stamp: (n: number) => void,
  refresh: () => Promise<void>,
) {
  const timer = useRef(0),
    pending = useRef(new Map<string, Snapshot>());
  function clear() {
    clearTimeout(timer.current);
    timer.current = 0;
    pending.current.clear();
  }
  useEffect(() => clear, [identity]);
  return useSocket<Snapshot>({
    identity,
    ticket: monitoring.fleetTicket,
    valid: isSnapshot,
    restore: refresh,
    clear,
    revoked() {
      update([]);
      void refresh();
    },
    receive(row) {
      pending.current.set(row.id, row);
      if (timer.current) return;
      timer.current = window.setTimeout(() => {
        const batch = new Map(pending.current);
        clear();
        update((rows) =>
          rows.map((r) => {
            const delta = batch.get(String(r.id));
            return delta && Number(delta.at) >= Number(r.at ?? 0)
              ? { ...r, ...delta }
              : r;
          }),
        );
        stamp(Date.now());
      }, 220);
    },
  });
}
