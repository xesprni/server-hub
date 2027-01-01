import { useRef, useState } from "react";
import { change, message } from "./useData";
import { meta } from "../i18n";
export type Snapshot = {
  sku_id: string;
  slug: string;
  revision: number;
  months: number;
  minor: string;
  translations: Record<string, { title: string }>;
  quota_gb: number;
  devices: number;
  regions: string;
  routing: boolean;
};
export type Line = { offer: Snapshot; quantity: number; sku_id: string };
export type Basket = { items: Line[]; total: string; version: string };
export type Channel = {
  kind: string;
  sandbox: boolean;
  pairs: string[] | null;
};
export type Wallet = { available: string; held: string; channels: Channel[] };
export type Order = {
  id: string;
  kind: string;
  status: string;
  channel: string;
  total: string;
  wallet: string;
  external: string;
  refunded: string;
  refunds: {
    id: string;
    state: string;
    amount: string;
    wallet: string;
    external: string;
    difference: string | null;
    created_at: string;
  }[];
  brand: { name: string; receipt: string };
  terms: Record<string, string>;
  locale: string;
  items: Line[];
  sandbox: boolean;
  created_at: string;
  expires_at: string;
  paid_at?: string;
  reference: string;
  payment: string;
  note: string;
  job: string;
  asset: string;
  network: string;
  quote_until: string;
  quote: {
    url?: string;
    uri?: string;
    address?: string;
    atoms?: string;
    decimals?: number;
    beneficiary?: string;
    account?: string;
    instructions?: string;
  };
};
export type Service = {
  status: "active" | "soon" | "over" | "expired" | "paused" | "revoked";
  used: string;
  quota: string;
  reset_at: string | null;
  report_at: string | null;
  locked: boolean;
  available: boolean;
  allowed: boolean;
  route: "mihomo" | "shadowrocket" | "";
  access_version: number;
  reset_at_request: string | null;
  synced: boolean;
  id: string;
  offer: Snapshot;
  active: boolean;
  expires_at: string;
  order_id: string;
};
export type Entry = {
  id: string;
  kind: string;
  at: string;
  minor: string;
  held_delta: string;
  available: string;
  held: string;
  order_id?: string;
};
export const dateTime = (value: string, lang: string) =>
  new Intl.DateTimeFormat(lang, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
export function title(v: Snapshot, lang: string) {
  const fields = v.translations;
  return (
    [lang, ...(meta(lang)?.fallback ?? []), "en", "zh-CN"]
      .map((k) => fields[k]?.title)
      .find(Boolean) ?? v.slug
  );
}
export function parseAmount(s: string) {
  s = s.trim();
  if (!/^(0|[1-9]\d{0,8})(\.\d{1,2})?$/.test(s)) return 0n;
  const [whole, fraction = ""] = s.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}
export function useWrite() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const active = useRef(false),
    previous = useRef({ signature: "", key: "" });
  async function run<T>(
    path: string,
    body: unknown = {},
    method = "POST",
  ): Promise<T | undefined> {
    if (active.current) return;
    const signature = JSON.stringify([path, body, method]);
    if (previous.current.signature !== signature)
      previous.current = { signature, key: crypto.randomUUID() };
    active.current = true;
    setBusy(true);
    setError("");
    try {
      const value = await change<T>(path, body, method, previous.current.key);
      previous.current.signature = "";
      return value;
    } catch (e) {
      setError(message(e));
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}
