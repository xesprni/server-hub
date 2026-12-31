import { useEffect, useRef, useState } from "react";
export type Stage =
  "idle" | "connecting" | "waiting" | "live" | "retry" | "revoked";
export const backoff = (n: number) =>
  Math.min(30000, 2000 * 2 ** Math.min(n, 4));
type Options<T> = {
  identity: string;
  ticket: () => Promise<string | null>;
  receive: (data: T) => void;
  clear: () => void;
  revoked: () => void;
  restore?: () => Promise<void>;
  deadline?: number;
};
export function useSocket<T>(options: Options<T>) {
  const latest = useRef(options);
  latest.current = options;
  const [phase, set] = useState<Stage>("idle"),
    [next, at] = useState(0),
    [revision, bump] = useState(0),
    [recovered, toast] = useState(false);
  useEffect(() => {
    const id = options.identity;
    toast(false);
    if (!id) {
      set("idle");
      at(0);
      return;
    }
    let ws: WebSocket | undefined,
      attempt = 0,
      timeout = 0,
      clock = 0,
      notice = 0,
      stopped = false,
      epoch = 0,
      ended = false;
    const cancel = () => {
      epoch++;
      clearTimeout(timeout);
      clearTimeout(clock);
      clearTimeout(notice);
      if (ws) {
        ws.onmessage = null;
        ws.onopen = null;
        ws.onclose = null;
        ws.close();
        ws = undefined;
      }
    };
    function fail(revoked = false) {
      cancel();
      if (stopped) return;
      latest.current.clear();
      toast(false);
      if (revoked) {
        ended = true;
        set("revoked");
        at(0);
        latest.current.revoked();
        return;
      }
      const ms = backoff(attempt++);
      at(Date.now() + ms);
      set("retry");
      clock = window.setTimeout(open, ms);
    }
    function resetClock() {
      clearTimeout(timeout);
      const interval = latest.current.deadline;
      if (interval) timeout = window.setTimeout(() => fail(), interval);
    }
    async function open() {
      if (stopped || document.hidden || ended) return;
      cancel();
      const mine = epoch;
      if (!attempt) {
        set("connecting");
        at(0);
      }
      try {
        const url = await latest.current.ticket();
        if (stopped || mine !== epoch) return;
        if (!url) {
          set("idle");
          return;
        }
        ws = new WebSocket(url);
        timeout = window.setTimeout(() => fail(), 16000);
        ws.onopen = async () => {
          resetClock();
          if (attempt && latest.current.restore) await latest.current.restore();
          if (stopped || mine !== epoch) return;
          at(0);
          if (attempt) {
            toast(true);
            notice = window.setTimeout(() => toast(false), 2500);
          }
          if (!latest.current.deadline) attempt = 0;
          set(latest.current.deadline ? "waiting" : "live");
        };
        ws.onmessage = (e) => {
          if (stopped || mine !== epoch) return;
          attempt = 0;
          resetClock();
          set("live");
          latest.current.receive(JSON.parse(e.data));
        };
        ws.onclose = (e) => fail(e.code === 1008);
      } catch (e) {
        if (!stopped && mine === epoch)
          fail([401, 403].includes((e as { status: number }).status));
      }
    }
    function visibility() {
      if (ended) return;
      if (document.hidden) {
        cancel();
        toast(false);
        set("idle");
        latest.current.clear();
      } else void open();
    }
    void open();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stopped = true;
      cancel();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [options.identity, revision]);
  return {
    phase,
    next,
    recovered,
    reconnect: () => bump((n) => n + 1),
    dismiss: () => toast(false),
  };
}
