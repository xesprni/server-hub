import { useEffect, useState } from "react";
import { read, ApiError } from "../client/http";
import type { Context, Profile, Site, Offer } from "../client/types";
export { change, bindProfile } from "../client/http";
export const message = (e: unknown) =>
  e instanceof ApiError ? e.message : "unknown";
export const context = (passive = false) =>
  read<Context>("/auth/context", undefined, passive);
export const config = (lang: string) =>
  read<Site>("/site-config?lang=" + encodeURIComponent(lang));
export function useData<T>(path: string, revision = 0) {
  const [state, set] = useState<{
    path: string;
    revision?: number;
    data?: T;
    error?: string;
  }>({
    path,
  });
  useEffect(() => {
    const ctl = new AbortController();
    read<T>(path, ctl.signal, revision > 0)
      .then((data) => {
        if (!ctl.signal.aborted) set({ path, revision, data });
      })
      .catch((e) => {
        if (!ctl.signal.aborted && e?.name !== "AbortError")
          set({ path, revision, error: message(e) });
      });
    return () => ctl.abort();
  }, [path, revision]);
  return state.path === path
    ? state
    : { path, revision: undefined, data: undefined, error: undefined };
}
export type { Context, Profile, Site, Offer };
