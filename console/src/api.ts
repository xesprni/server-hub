import { phrase } from "./locale";
import type { Row, Receipt } from "./models";
export type { Row } from "./models";
export const base = import.meta.env.VITE_HUB || "http://127.0.0.1:8080";
export const monitor = import.meta.env.VITE_MONITOR || "http://127.0.0.1:8787";
export async function request<T = Row>(
  path: string,
  body?: Row,
  method = body ? "POST" : "GET",
  token = sessionStorage.getItem("session"),
): Promise<T> {
  const response = await fetch(base + path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    redirect: "error",
    signal: AbortSignal.timeout(16000),
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => {
    throw Error(phrase("暂时无法连接，请稍后刷新"));
  });
  if (response.status === 401) {
    sessionStorage.clear();
    throw Object.assign(Error(phrase("凭据无效或会话已过期，请重新登录")), {
      status: 401,
    });
  }
  if (response.status === 403)
    throw Object.assign(Error(phrase("当前角色或主机策略不允许此操作")), {
      status: 403,
    });
  if (!response.ok)
    throw Object.assign(
      Error(
        (await response.json().catch(() => null))?.error ||
          phrase("暂时无法连接，请稍后刷新"),
      ),
      { status: response.status },
    );
  return response.json();
}
export const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));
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
