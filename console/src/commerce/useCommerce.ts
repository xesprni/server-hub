import { useState, useEffect, useRef } from "react";
import { request } from "../api";
import { txt } from "../locale";
import type { Row } from "../models";
export type Product = {
  slug: string;
  position: number;
  featured: boolean;
  scene: string;
  group_code: string;
  routing_id: number | null;
  prices: { months: number; minor: string }[];
  quota_gb: number;
  devices: number;
  mbps: number;
  period_days: number;
  regions: string;
  clients: string;
  translations: Record<string, { title: string; description: string }>;
};
export type Item = {
  id: string;
  listed: boolean;
  routing_revision: number | null;
  revision: number;
  product: Product;
};
export type Shelf = {
  items: Item[];
  groups: string[];
  plans: { id: number; revision: number; group: string; name: string }[];
};
export type Brand = {
  name: string;
  logo: string;
  slogans: Record<string, string>;
  mail: string;
  receipt: string;
  prefix: string;
};
export type Brands = {
  revision: number;
  versions: { id: string; author: string; expected: number; config: Brand }[];
  history: {
    revision: number;
    id: string;
    publisher: string;
    at: string;
    rollback: number | null;
  }[];
};
export type Customer = {
  id: string;
  nickname: string | null;
  email: string;
  verified: boolean;
  frozen: boolean;
  enrolled: boolean;
  locale: string;
  timezone: string;
  revision: number;
  wallet_version?: number;
  at: string;
};
export function useList<T>(path: string, refresh: number, mutation = 0) {
  // Invalidate a committed mutation synchronously during render. A background
  // revalidation of the same generation keeps an open operator draft intact.
  const [result, set] = useState<{
    path: string;
    mutation: number;
    data?: T;
    error: string;
  }>();
  useEffect(() => {
    const control = new AbortController();
    request<T>("/commerce/" + path, undefined, "GET", undefined, control.signal)
      .then((data) => {
        if (!control.signal.aborted) set({ path, mutation, data, error: "" });
      })
      .catch((e) => {
        if (!control.signal.aborted) set({ path, mutation, error: e.message });
      });
    return () => control.abort();
  }, [path, refresh, mutation]);
  return result?.path === path && result.mutation === mutation
    ? result
    : { data: undefined, error: "" };
}
const conflicts: Record<string, string> = {
  insufficient_funds: txt(
    "可用余额不足，请核对账户余额",
    "Insufficient available balance",
  ),
  return_evidence: txt(
    "金额超出容限，请先核实匹配的银行借记凭证",
    "Outside tolerance. Verify a matching bank debit first.",
  ),
  return_conflict: txt(
    "金额与银行借记记录不符，请重新核对",
    "Amount conflicts with bank debit records. Recheck the evidence.",
  ),
  refund_limit: txt(
    "退款金额超过可退余额",
    "Amount exceeds the remaining refund",
  ),
  full_refund: txt(
    "未开通订单只能全额退款",
    "Unfulfilled orders require a full refund",
  ),
  external_share: txt(
    "此通道只能全额退回外部款项",
    "Return the full external payment for this channel",
  ),
  renewal_conflict: txt(
    "已有续费或撤销正在处理，请核对服务期限",
    "Check existing renewals or reversals",
  ),
  duplicate_transfer: txt(
    "流水已使用或与订单不符，请核对凭证",
    "Transfer already claimed or mismatched",
  ),
};
export function useWrite(done: () => void) {
  const active = useRef(false);
  function reset() {
    if (active.current) return false;
    setError("");
    return true;
  }
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  // An interrupted write may already be committed. Retry within this form
  // only; a new form, method, resource, revision or payload is a new intent.
  const intents = useRef(
    new WeakMap<HTMLFormElement, { signature: string; key: string }>(),
  );
  const submit = async (
    form: HTMLFormElement,
    path: string,
    make: (f: FormData) => Row,
    method = "POST",
  ) => {
    if (active.current) return;
    active.current = true;

    setBusy(true);
    setError("");
    try {
      const values = new FormData(form);
      const body = { ...make(values), reason: values.get("reason") };
      const signature = JSON.stringify([method, path, body]);
      const last = intents.current.get(form);
      const key =
        last?.signature === signature ? last.key : crypto.randomUUID();
      intents.current.set(form, { signature, key });
      await request(
        "/commerce/" + path,
        body,
        method,
        undefined,
        undefined,
        key,
      );
      intents.current.delete(form);
      done();
    } catch (e) {
      setError(
        (e as { status?: number }).status === 409
          ? (conflicts[(e as { code?: string }).code ?? ""] ??
              txt(
                "记录已变更，请刷新后重试",
                "Record changed. Refresh and retry.",
              ))
          : String((e as Error).message),
      );
    } finally {
      active.current = false;
      setBusy(false);
    }
  };
  return { busy, error, submit, reset };
}
// Only locale metadata is shared with the separately built storefront.
export const languages = Object.values(
  import.meta.glob<{ tag: string }>("../../../portal/locales/*/meta.json", {
    eager: true,
    import: "default",
  }),
)
  .map((pack) => pack.tag)
  .sort((a, b) => Number(a === "en") - Number(b === "en"));
export const mandatory = (tag: string) => tag === "zh-CN" || tag === "en";
export function cents(value: string) {
  value = value.trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(value))
    throw Error(txt("请输入有效的美元金额", "Enter a USD amount"));
  const [whole, part = ""] = value.split(".");
  const result = BigInt(whole) * 100n + BigInt(part.padEnd(2, "0"));
  if (!result) throw Error(txt("金额必须大于零", "Price must be positive"));
  return String(result);
}
export function dollars(minor: string) {
  return (
    String(BigInt(minor) / 100n) +
    "." +
    String(BigInt(minor) % 100n).padStart(2, "0")
  );
}
export function productForm(v: FormData, initial?: Product) {
  const get = (n: string) => String(v.get(n) ?? "").trim();
  const translations = { ...initial?.translations };
  for (const tag of languages) {
    const title = get(tag + "-title"),
      description = get(tag + "-description");
    if (title && description) translations[tag] = { title, description };
    else if (!title && !description && !mandatory(tag))
      delete translations[tag];
    else
      throw Error(
        txt("请补全名称和简介", "Complete each title and description"),
      );
  }
  const prices = [1, 3, 6, 12]
    .filter((n) => get("usd" + n))
    .map((months) => ({ months, minor: cents(get("usd" + months)) }));
  if (!prices.length)
    throw Error(txt("至少需要一个周期", "Add a price for at least one term"));
  const plan = get("plan");
  if (plan !== "none" && !/^[1-9]\d*$/.test(plan))
    throw Error(txt("请选择分流方案", "Select a routing plan"));
  return {
    translations,
    prices,
    group_code: get("group"),
    routing_id: plan === "none" ? null : Number(plan),
    slug: get("slug"),
    position: Number(get("position")),
    featured: v.has("featured"),
    scene: get("scene"),
    quota_gb: Number(get("quota_gb")),
    period_days: Number(get("period_days")),
    mbps: Number(get("mbps")),
    devices: Number(get("devices")),
    regions: get("regions"),
    clients: get("clients"),
  };
}
