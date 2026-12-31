import { useEffect, useRef, useState } from "react";
import { backoff, retryLimit } from "./retry";
import { lifetime, revalidate } from "../client/session";
export type Stage =
  "idle" | "connecting" | "waiting" | "live" | "retry" | "revoked" | "paused";
type Options<T> = {
  identity: string;
  ticket: (signal: AbortSignal) => Promise<string | null>;
  receive: (data: T) => void;
  valid: (value: unknown) => value is T;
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
    const scope = lifetime();
    if (scope.aborted) return;
    let ticket: AbortController | undefined;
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
      ticket?.abort();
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
      if (attempt >= retryLimit) {
        ended = true;
        set("paused");
        at(0);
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
        ticket = new AbortController();
        const url = await latest.current.ticket(ticket.signal);
        if (stopped || mine !== epoch) return;
        if (!url) {
          set("idle");
          return;
        }
        ws = new WebSocket(url);
        timeout = window.setTimeout(() => fail(), 16000);
        ws.onopen = async () => {
          resetClock();
          if (attempt && latest.current.restore) {
            try {
              await latest.current.restore();
            } catch {
              if (!stopped && mine === epoch) fail();
              return;
            }
          }
          if (stopped || mine !== epoch) return;
          at(0);
          if (attempt) {
            toast(true);
            notice = window.setTimeout(() => toast(false), 2500);
          }

          set(latest.current.deadline ? "waiting" : "live");
        };
        ws.onmessage = (e) => {
          if (stopped || mine !== epoch) return;
          try {
            const data: unknown = JSON.parse(e.data);
            const opts = latest.current;
            if (!opts.valid(data)) return fail();
            opts.receive(data);
          } catch {
            fail();
            return;
          }
          attempt = 0;
          resetClock();
          set("live");
        };
        ws.onclose = (e) => {
          if (stopped || mine !== epoch) return;
          if (e.code === 1008) {
            revalidate(scope);
            return;
          }
          fail();
        };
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
    const stop = () => {
      stopped = true;
      cancel();
      document.removeEventListener("visibilitychange", visibility);
    };
    scope.addEventListener("abort", stop, { once: true });
    void open();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stop();
      scope.removeEventListener("abort", stop);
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
