import { useEffect, useState } from "react";
import { request } from "../api";

// Scope responses to both the authenticated session (request) and the selected resource.
export function useQuery<T>(path?: string) {
  const [value, set] = useState<{ path: string; data?: T; error?: string }>();
  const [revision, retry] = useState(0);
  useEffect(() => {
    if (!path) {
      set(undefined);
      return;
    }
    const c = new AbortController();
    set(undefined);
    request<T>(path, undefined, "GET", undefined, c.signal)
      .then((data) => {
        if (!c.signal.aborted) set({ path, data });
      })
      .catch((e) => {
        if (!c.signal.aborted) set({ path, error: String(e) });
      });
    return () => c.abort();
  }, [path, revision]);
  const current = path === value?.path ? value : undefined;
  return {
    data: current?.data,
    error: current?.error,
    loading: !!path && !current,
    reload: () => retry((n) => n + 1),
  };
}
