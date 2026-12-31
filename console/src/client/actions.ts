import type { Account, RecordItem, Instance } from "../models";
import { lifetime, token, enter, invalidate } from "./session";
import { base, request, type Row } from "../api";
function revoke(old: string | null) {
  // Revocation cannot race with a later login or clear its credentials.
  if (old)
    void fetch(base + "/logout", {
      method: "POST",
      body: "{}",
      headers: {
        Authorization: "Bearer " + old,
        "Content-Type": "application/json",
      },
      redirect: "error",
      keepalive: true,
      signal: AbortSignal.timeout(16000),
    }).catch(() => {});
}
export const account = {
  active: () => !!token(),
  current: (signal?: AbortSignal) =>
    request<Account>("/me", undefined, "GET", undefined, signal),
  async login(key: string) {
    const scope = lifetime();
    const session = await request<{ session: string }>(
      "/sessions",
      {},
      "POST",
      key,
    );
    if (scope.aborted || !enter(session.session, scope))
      revoke(session.session);
  },
  logout() {
    const old = token();
    invalidate(lifetime());
    revoke(old);
  },
};
export function resource(
  path: string,
  detail: string,
  query: string,
  signal?: AbortSignal,
) {
  return detail
    ? request<RecordItem>(
        path + "/" + detail,
        undefined,
        "GET",
        undefined,
        signal,
      ).then((r) => [r])
    : request<RecordItem[]>(path + query, undefined, "GET", undefined, signal);
}
export const hosts = {
  inspect: (id: string) =>
    request<{ url: string }>("/tasks/" + id + "/inspect", {}),
  result: (id: string) => request("/tasks/" + id),
  instances: (id: string, signal?: AbortSignal) =>
    request<Instance[]>(
      "/hosts/" + id + "/instances",
      undefined,
      "GET",
      undefined,
      signal,
    ),
  revoke: (id: string) => request("/hosts/" + id + "/revoke", {}),
  preview: (host: string, id: string) =>
    request<{ instance: Instance & { nodes: string[] }; fingerprint: string }>(
      "/instances/" + id + "/adoption-preview",
      { host },
    ),
  adopt: (host: string, id: string, fingerprint: string, adopted: boolean) =>
    request("/instances/" + id + "/adoptions", { host, fingerprint, adopted }),
};
export const releases = {
  decide: (id: string, action: string, task?: number) =>
    request("/releases/" + id + "/decisions", { action, task }),
  submit: (plan: Row, recovery: Row) =>
    request(plan.node_id ? "/nodes/" + plan.node_id + "/deploy" : "/releases", {
      artifact: plan.artifact,
      recovery: plan.exception ? recovery : undefined,
    }),
};
export function subscription(
  id: string,
  action: "rotate-link" | "rotate-credential" | "reset",
) {
  return request("/subscriptions/" + id + "/" + action, {});
}
