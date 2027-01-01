import {
  verifyAgain,
  invalidate,
  lifetime,
  token as activeToken,
} from "./client/session";
import { phrase } from "./locale";
import type { Account, Row, Receipt } from "./models";
export type { Row } from "./models";
export const base = import.meta.env.VITE_HUB || "http://127.0.0.1:8080";
export const monitor = import.meta.env.VITE_MONITOR || "http://127.0.0.1:8787";
const identities = new WeakMap<AbortSignal, string>();
export class TaskAttestationDenied extends Error {}
export function submitTaskFence<T>(id: string, body: Row, signer: Account) {
  return send<T>(
    "/tasks/" + id + "/fence",
    body,
    "POST",
    activeToken(),
    undefined,
    signer,
  );
}
export function request<T = Row>(
  path: string,
  body?: Row,
  method = body ? "POST" : "GET",
  token = activeToken(),
  signal?: AbortSignal,
  idempotencyKey?: string,
) {
  return send<T>(path, body, method, token, signal, undefined, idempotencyKey);
}
async function send<T>(
  path: string,
  body: Row | undefined,
  method: string,
  token: string | null,
  signal?: AbortSignal,
  signer?: Account,
  idempotencyKey?: string,
): Promise<T> {
  const session = lifetime();
  const guard = AbortSignal.any([
    session,
    AbortSignal.timeout(16000),
    ...(signal ? [signal] : []),
  ]);
  const response = await fetch(base + path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      ...(body && idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      "Content-Type": "application/json",
    },
    redirect: "error",
    signal: guard,
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => {
    throw Error(phrase("暂时无法连接，请稍后刷新"));
  });
  guard.throwIfAborted();
  if (response.status === 401 || response.status === 403) {
    const message =
      response.status === 401
        ? phrase("凭据无效或会话已过期，请重新登录")
        : phrase("当前角色或主机策略不允许此操作");
    if (
      response.status === 403 &&
      path.startsWith("/commerce/") &&
      token &&
      token === activeToken()
    ) {
      const previous = identities.get(session);
      const fresh = await request<Account>(
        "/me",
        undefined,
        "GET",
        token,
        guard,
      ).catch(() => undefined);
      if (session.aborted || signal?.aborted || token !== activeToken())
        throw Error(message);
      if (
        !fresh ||
        guard.aborted ||
        typeof fresh.name !== "string" ||
        !fresh.name ||
        !Array.isArray(fresh.permissions) ||
        fresh.scope ||
        !fresh.commerce ||
        JSON.stringify(fresh) !== previous
      )
        verifyAgain(session);
      throw Object.assign(Error(message), { status: 403 });
    }
    // A task's first signer is not exposed by GET /tasks. Only this POST
    // can be a local countersignature refusal after a fresh identity check.
    if (
      response.status === 403 &&
      signer &&
      token &&
      token === activeToken() &&
      method === "POST" &&
      /^\/tasks\/[1-9]\d{0,18}\/fence$/.test(path)
    ) {
      const fresh = await request<Account>(
        "/me",
        undefined,
        "GET",
        token,
        guard,
      ).catch(() => undefined);
      if (
        fresh &&
        !guard.aborted &&
        token === activeToken() &&
        Array.isArray(fresh.permissions) &&
        fresh.permissions.includes("admin") &&
        !fresh.scope &&
        (!fresh.menus?.length || fresh.menus.includes("hosts")) &&
        JSON.stringify(fresh) === JSON.stringify(signer)
      )
        throw new TaskAttestationDenied(message);
    }
    if (
      path !== "/sessions" &&
      (path !== "/me" || response.status === 401) &&
      token === activeToken()
    )
      invalidate(session, message);
    throw Object.assign(Error(message), { status: response.status });
  }
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw Object.assign(
      Error(detail?.error || phrase("暂时无法连接，请稍后刷新")),
      { status: response.status, code: detail?.code },
    );
  }
  const result = await response.json();
  guard.throwIfAborted();
  if (path === "/me" && token === activeToken())
    identities.set(session, JSON.stringify(result));
  return result;
}
export async function sleep(ms: number) {
  const signal = lifetime();
  await new Promise((resolve) => setTimeout(resolve, ms));
  signal.throwIfAborted();
}
export function checkUncertain(state: string, url: string) {
  if (state === "unknown")
    throw Error(
      phrase("任务结果待核实，请勿重复执行。任务编号 ") + url.split("/").at(-1),
    );
}
export async function task(
  host: string,
  op: string,
  service = "",
  args: Row = {},
) {
  const { url } = await request<{ url: string }>("/hosts/" + host + "/tasks", {
    op,
    service,
    args,
  });
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    const r = await request<Receipt>(url);
    if (["queued", "sent"].includes(r.state)) continue;
    checkUncertain(r.state, url);
    if (!r.result?.ok) throw Error(r.result?.error || r.state);
    return r.result.data;
  }
  throw Error(phrase("任务仍在执行，可通过 ") + url + phrase(" 查询结果"));
}
