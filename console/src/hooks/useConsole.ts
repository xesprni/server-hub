import { canVisit, capability, subview } from "../shell/domains";
import {
  sessionMessage,
  revalidate,
  lifetime,
  sessionRevision,
  subscribe,
} from "../client/session";
import { backoff, retryLimit } from "../monitor/retry";
import { monitoring } from "../monitor/api";
import { useFleetFeed } from "../monitor/fleet/useFleetFeed";
import { phrase } from "../locale";
import { useSyncExternalStore, useState, useEffect, useRef } from "react";
import {
  output as result,
  type Account,
  type Row,
  type RecordItem,
} from "../models";
import { account, resource } from "../client/actions";
import { nav } from "../navigation";
import { type Run } from "../forms-model";
import { type Form } from "../forms-model";
export const useSessionVersion = () =>
  useSyncExternalStore(subscribe, sessionRevision);
export function useConsole() {
  const [me, setMe] = useState<Account>(),
    [statusCode, recordStatus] = useState<number>(),
    [error, setError] = useState(sessionMessage),
    [busy, setBusy] = useState(false),
    [rows, setRows] = useState<RecordItem[]>([]),
    [q, filter] = useState(""),
    [form, edit] = useState<Form>(),
    [output, show] = useState<Row>(),
    [last, setLast] = useState(0);
  const [, render] = useState(0);
  const [, first = "", detail = ""] = location.pathname.split("/");
  const route =
    first === "commerce"
      ? first + "/" + detail
      : first === "routing" && detail === "sources"
        ? "routing/sources"
        : first;
  const can = (p: string) => capability(me, p);
  const pages = nav.filter(([key]) => canVisit(me, key));
  const requested = nav.find(([key]) => key === route);
  const permitted = pages.find(([key]) => key === route);
  // Do not resolve a known but denied deep link to an unrelated default page.
  const denied = !!route && !permitted;
  const [page, title, , , columns] =
    permitted ?? requested ?? pages[0] ?? nav[0];
  const canOpen = (key: string) => canVisit(me, key);
  const view = subview(page);

  const overview = ["monitor", "alerts", "billing"].includes(page);
  const path = "/" + page;
  const selected =
    detail &&
    /^[\w.-]+$/.test(detail) &&
    ["releases", "subscriptions", "hosts", "monitor"].includes(page);
  const current =
    page === "monitor" && selected
      ? rows.find((r) => r.id === detail)
      : rows[0];
  const currentRows = useRef(rows);
  currentRows.current = rows;
  const generation = useRef(0);
  const scope = lifetime();
  const loading = useRef<AbortController | undefined>(undefined);
  const [fleetKey, setFleetKey] = useState("");

  const verifyList = useRef<() => void>(() => {});
  const retry = useRef(0),
    timer = useRef(0);
  const refresh = async () => {
    clearTimeout(timer.current);
    if (scope.aborted) return;
    loading.current?.abort();
    const controller = new AbortController();
    loading.current = controller;
    const signal = controller.signal;
    const id = ++generation.current;
    setError("");
    if (!pages.length || denied) return;
    try {
      const data =
        page.startsWith("commerce/") ||
        page.startsWith("routing") ||
        view === "reports"
          ? []
          : overview || view === "channels"
            ? await monitoring.snapshot(
                page === "monitor" && selected ? detail : undefined,
                signal,
              )
            : await resource(
                path,
                selected ? detail : "",
                location.search,
                signal,
              );
      if (generation.current !== id) return;
      if (page === "monitor" && selected && !data.some((r) => r.id === detail))
        throw Object.assign(new Error("Forbidden"), { status: 403 });
      if (page === "monitor" && !selected)
        setFleetKey(
          data
            .map((r) => r.id)
            .sort()
            .join("|"),
        );
      retry.current = 0;
      setRows(data);
      recordStatus(undefined);
      setLast(Date.now());
    } catch (e) {
      if (generation.current !== id || scope.aborted || signal.aborted) return;
      // A background failure must not destroy a still-authorized draft.
      if (
        (e as { status?: number }).status !== 401 &&
        (e as { status?: number }).status !== 403 &&
        currentRows.current.length &&
        (page === "monitor" ||
          page === "alerts" ||
          page === "hosts" ||
          view === "channels")
      ) {
        setError(String(e));
        return;
      }
      setRows([]);
      edit(undefined);
      show(undefined);
      setLast(0);
      const status = (e as { status?: number }).status;
      recordStatus(status);
      if (status === 401 || status === 403) {
        setFleetKey("");
        filter("");
      } else if (overview && retry.current < retryLimit)
        timer.current = window.setTimeout(() => {
          if (!document.hidden) void refresh();
        }, backoff(retry.current++));
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const feed = useFleetFeed(
    me && !denied && page === "monitor" && !selected ? fleetKey : "",
    setRows,
    setLast,
    refresh,
  );
  const run: Run = async (fn) => {
    if (busy || scope.aborted) return;
    setBusy(true);
    setError("");
    try {
      const r = await fn();
      if (scope.aborted) return;
      if (r) show(result(r));
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const identity = new AbortController();
    if (account.active())
      account
        .current(identity.signal)
        .then(setMe)
        .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    return () => {
      clearTimeout(timer.current);
      identity.abort();
      generation.current++;
      loading.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (me) {
      if (route && !nav.some(([k]) => k === route)) {
        setError(phrase("页面不存在"));
        return;
      }
      void refresh();
    }
  }, [me, page, detail]);

  useEffect(() => {
    if (!me) return;
    const update = async () => {
      if (!document.hidden) {
        await refresh();
        if (page === "subscriptions" && !scope.aborted) verifyList.current();
      }
    };
    const timer =
      page === "monitor" ? window.setInterval(update, 60000) : undefined;
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [me, page]);
  // A long-lived routing editor must not retain eligible subscriptions or a
  // preview after a session loses its menu, role or group membership.
  useEffect(() => {
    if (
      !me ||
      !(
        page.startsWith("commerce/") ||
        page.startsWith("routing") ||
        page === "subscriptions" ||
        page === "nodes"
      )
    )
      return;
    const controller = new AbortController();
    let ticket = 0;
    const verify = async () => {
      if (document.hidden || scope.aborted) return;
      const n = ++ticket;
      try {
        const current = await account.current(controller.signal);
        if (
          n !== ticket ||
          controller.signal.aborted ||
          scope.aborted ||
          JSON.stringify(current) === JSON.stringify(me)
        )
          return;
        generation.current++;
        loading.current?.abort();
        setRows([]);
        edit(undefined);
        show(undefined);
        setFleetKey("");
        setLast(0);
        setMe(current);
      } catch {
        if (!controller.signal.aborted && !scope.aborted && n === ticket)
          revalidate(scope);
      }
    };
    const interval = window.setInterval(verify, 10000);
    window.addEventListener("focus", verify);
    if (page === "subscriptions") verifyList.current = verify;
    else document.addEventListener("visibilitychange", verify);
    return () => {
      clearInterval(interval);
      controller.abort();
      window.removeEventListener("focus", verify);
      verifyList.current = () => {};
      document.removeEventListener("visibilitychange", verify);
    };
  }, [me, page, scope]);
  const login = async (key: string) => {
    setBusy(true);
    try {
      await account.login(key);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return {
    me,
    statusCode,
    denied,
    canOpen,
    view,
    overview,
    feed,
    connected: feed.phase === "live",
    error,
    busy,
    rows,

    q,
    filter,
    form,
    edit,
    output,
    show,
    last,
    detail,
    can,
    pages,
    page,
    title,
    columns,
    path,
    selected,
    current,
    refresh,
    run,
    next: () => {
      const last = rows.at(-1);
      if (!last) return;
      const query = new URLSearchParams(location.search);
      const asc = [
        "roles",
        "grants",
        "hosts",
        "monitor",
        "machines",
        "nodes",
        "release-policies",
        "traffic",
      ].includes(page);
      const tuple = page === "quota-events" || page === "notifications";
      if (tuple) query.set("before", String(last.at));
      query.set(
        asc || tuple ? "after" : "before",
        String(last.id ?? last.subscription ?? last.scope ?? last.name),
      );
      if (page === "quota-events")
        query.set("reset", String(last.reset_report));
      if (page === "traffic") query.set("after_node", String(last.node));
      location.search = query.toString();
    },
    login,
    changeHostTab(url: string) {
      const target = new URL(url, location.href);
      const [, key, id] = target.pathname.split("/");
      if (!["monitor", "hosts"].includes(key) || id !== detail || !canOpen(key))
        return;
      if (key !== page) {
        loading.current?.abort();
        generation.current++;
        setRows([]);
        setLast(0);
        setError("");
        edit(undefined);
        show(undefined);
      }
      history.replaceState(history.state, "", url);
      render((n) => n + 1);
    },
    logout: account.logout,
  };
}
