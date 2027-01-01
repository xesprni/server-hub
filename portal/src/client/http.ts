import type { Context } from "./types";
export function cookie(name: string) {
  return document.cookie
    .split("; ")
    .find((p) => p.startsWith(name + "="))
    ?.slice(name.length + 1);
}
export class ApiError extends Error {}
let actor: string | undefined;
export function bindProfile(next?: string) {
  if (actor && actor !== next) reset();
  actor = next;
}
let epoch = 0;
let guard = new AbortController();
export function reset() {
  epoch++;
  guard.abort();
  guard = new AbortController();
}
async function call<T>(path: string, init: RequestInit): Promise<T> {
  const generation = epoch;
  const res = await fetch("/api" + path, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([
      guard.signal,
      AbortSignal.timeout(12000),
      ...(init.signal ? [init.signal] : []),
    ]),
  });
  const data = await res.json().catch(() => null);
  if (generation !== epoch) throw new DOMException("expired", "AbortError");
  if (!res.ok) {
    if (data?.code === "SESSION_EXPIRED")
      window.dispatchEvent(new Event("session-ended"));
    throw new ApiError(data?.code || "UNAVAILABLE");
  }
  return data as T;
}
export const read = <T>(path: string, signal?: AbortSignal, passive = false) =>
  call<T>(path, {
    signal,
    headers: passive ? { "X-Portal-Poll": "1" } : undefined,
  });
export async function change<T = void>(
  path: string,
  body: unknown = {},
  method = "POST",
  key?: string,
) {
  const { profile } = await read<Context>("/auth/context");
  if (
    (path.startsWith("/me") || key || path === "/auth/logout") &&
    (!profile || profile.id !== actor)
  ) {
    window.dispatchEvent(new Event("session-ended"));
    throw new ApiError("SESSION_EXPIRED");
  }
  const csrf = cookie(
    location.protocol === "https:"
      ? "__Host-portal-xsrf"
      : "local_portal_" + location.port + "-xsrf",
  );
  if (!csrf) throw new ApiError("FORBIDDEN");
  return call<T>(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Portal-Csrf": csrf,
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    body: JSON.stringify(body),
  });
}
