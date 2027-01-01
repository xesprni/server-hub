import { useEffect, useState, useRef } from "react";
import { change, message, useData } from "./useData";
import { whenVisible } from "./visible";
export type Letter = {
  id: string;
  category: string;
  template: string;
  created_at: string;
  read: boolean;
  action: "" | "order" | "service" | "renew";
  target: string | null;
  content: Record<string, { title: string; body: string }> & {
    amount?: string;
    expires_at?: string;
  };
};
type Page = { items: Letter[]; unread: number; total: number };
export function destination(letter: Letter) {
  const id = letter.target;
  if (
    typeof id !== "string" ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
  )
    return;
  switch (letter.action) {
    case "order":
      return "/finance?order=" + id;
    case "service":
      return "/services/" + id;
    case "renew":
      return "/services/" + id + "#renew-" + id;
  }
}
export function useInbox(filter = "all", offset = 0, limit = 20) {
  const [tick, bump] = useState(0),
    [fault, fail] = useState("");
  const pending = useRef(new Set<string>());
  const result = useData<Page>(
    "/inbox?filter=" + filter + "&offset=" + offset + "&limit=" + limit,
    tick,
  );
  const refresh = () => bump((x) => x + 1);
  useEffect(() => {
    window.addEventListener("inbox-changed", refresh);
    return () => window.removeEventListener("inbox-changed", refresh);
  }, []);
  useEffect(() => {
    if (result.revision === tick) return whenVisible(refresh, 15000);
  }, [tick, result.revision]);
  async function mark(id?: string) {
    const path = id ? "/inbox/" + id + "/read" : "/inbox/read-all";
    if (pending.current.has(path)) return;
    pending.current.add(path);
    fail("");
    try {
      await change(path, {}, "POST", crypto.randomUUID());
      window.dispatchEvent(new Event("inbox-changed"));
      return true;
    } catch (e) {
      fail(message(e));
      return false;
    } finally {
      pending.current.delete(path);
    }
  }
  return { ...result, refresh, mark, fault };
}
