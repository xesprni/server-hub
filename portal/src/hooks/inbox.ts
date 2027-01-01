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
type Page = {
  items: Letter[];
  selected?: Letter;
  unread: number;
  total: number;
  offset: number;
};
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
function useFeed<T>(path: string) {
  const [tick, bump] = useState(0);
  const result = useData<T>(path, tick);
  const refresh = () => bump((x) => x + 1);
  useEffect(() => {
    window.addEventListener("inbox-changed", refresh);
    return () => window.removeEventListener("inbox-changed", refresh);
  }, []);
  useEffect(() => {
    if (result.revision === tick) return whenVisible(refresh, 5000);
  }, [tick, result.revision]);
  return { ...result, refresh };
}
export function useUnread() {
  return useFeed<{ unread: number }>("/inbox/unread");
}
export function useInbox(filter = "all", offset = 0, limit = 20, cursor = "") {
  const [failure, fail] = useState<{ id?: string; code: string }>();
  const pending = useRef(new Set<string>());
  const result = useFeed<Page>(
    "/inbox?filter=" +
      filter +
      "&offset=" +
      offset +
      "&limit=" +
      limit +
      cursor,
  );
  async function mark(id?: string) {
    const path = id ? "/inbox/" + id + "/read" : "/inbox/read-all";
    if (pending.current.has(path)) return;
    pending.current.add(path);
    fail(undefined);
    try {
      await change(path, {}, "POST", crypto.randomUUID());
      window.dispatchEvent(new Event("inbox-changed"));
      return true;
    } catch (e) {
      fail({ id, code: message(e) });
      return false;
    } finally {
      pending.current.delete(path);
    }
  }
  return {
    ...result,
    mark,
    fault: failure?.code,
    retryMark: () => failure && mark(failure.id),
  };
}
