import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { monitoring } from "../api";
import type { RecordItem } from "../../models";
import type { Snapshot } from "../../telemetry";

// One stream per visible dashboard. Coalesce bursts without touching focus
// or reordering the card that is being operated by keyboard.
export function useFleetFeed(
  enabled: boolean,
  update: Dispatch<SetStateAction<RecordItem[]>>,
  stamp: (t: number) => void,
  refresh: () => Promise<void>,
) {
  const [connected, status] = useState(false);
  useEffect(() => {
    if (!enabled) {
      status(false);
      return;
    }
    const pending = new Map<string, Snapshot>();
    let done = false,
      ws: WebSocket | undefined,
      timer = 0,
      flush = 0,
      retries = 0;
    function clear() {
      clearTimeout(timer);
      clearTimeout(flush);
      flush = 0;
      pending.clear();
      if (ws) {
        ws.onclose = null;
        ws.onmessage = null;
        ws.onopen = null;
        ws.close();
        ws = undefined;
      }
    }
    function retry() {
      if (done || document.hidden) return;
      status(false);
      timer = window.setTimeout(
        connect,
        Math.min(60000, 3000 * 2 ** Math.min(5, retries++)),
      );
    }
    async function connect() {
      if (done || document.hidden) return;
      try {
        const url = await monitoring.fleetTicket();
        if (!url || done || document.hidden || ws) return;
        ws = new WebSocket(url);
        ws.onopen = () => {
          status(true);
          retries = 0;
        };
        ws.onmessage = (e) => {
          const row = JSON.parse(e.data) as Snapshot;
          pending.set(row.id, row);
          if (!flush)
            flush = window.setTimeout(() => {
              const batch = new Map(pending);
              pending.clear();
              flush = 0;
              update((rows) =>
                rows.map((old) => {
                  const delta = batch.get(String(old.id));
                  return delta && Number(delta.at) >= Number(old.at ?? 0)
                    ? { ...old, ...delta }
                    : old;
                }),
              );
              stamp(Date.now());
            }, 220);
        };
        ws.onclose = (e) => {
          clear();
          status(false);
          if (e.code === 1008) {
            update([]);
            void refresh();
            return;
          }
          retry();
        };
      } catch {
        retry();
      }
    }
    function visibility() {
      if (document.hidden) {
        clear();
        status(false);
      } else void connect();
    }
    void connect();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      done = true;
      clear();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [enabled]);
  return connected;
}
