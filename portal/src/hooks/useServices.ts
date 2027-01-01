import { useState, useEffect } from "react";
import { read } from "../client/http";
import { message } from "./useData";
import type { Service } from "./shop";
export function useServices(tick: number) {
  const [state, set] = useState<{
    data?: Service[];
    error?: string;
    revision?: number;
  }>({});
  useEffect(() => {
    const c = new AbortController();
    async function list() {
      const rows = new Map<string, Service>();
      for (let start = 0; ; start += 20) {
        const part = await read<Service[]>(
          "/services?offset=" + start,
          c.signal,
          tick > 0,
        );
        if (c.signal.aborted) return;
        for (const s of part) rows.set(s.id, s);
        if (part.length < 20) break;
      }
      set({ data: [...rows.values()], revision: tick });
    }
    list().catch((e) => {
      if (!c.signal.aborted) set({ error: message(e) });
    });
    return () => c.abort();
  }, [tick]);
  return state;
}
