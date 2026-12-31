import type { Account, RecordItem, Instance } from "../models";
import { request, type Row } from "../api";
export const account = {
  active: () => !!sessionStorage.getItem("session"),
  current: () => request<Account>("/me"),
  async login(key: string) {
    const session = await request<{ session: string }>(
      "/sessions",
      {},
      "POST",
      key,
    );
    sessionStorage.setItem("session", session.session);
    return this.current();
  },
  async logout() {
    try {
      await request("/logout", {});
    } finally {
      sessionStorage.clear();
      location.assign("/");
    }
  },
};
export function resource(path: string, detail: string, query: string) {
  return detail
    ? request<RecordItem>(path + "/" + detail).then((r) => [r])
    : request<RecordItem[]>(path + query);
}
export const hosts = {
  inspect: (id: string) =>
    request<{ url: string }>("/tasks/" + id + "/inspect", {}),
  result: (id: string) => request("/tasks/" + id),
  instances: (id: string) => request<Instance[]>("/hosts/" + id + "/instances"),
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
