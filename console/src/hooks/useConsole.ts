import { monitoring } from "../monitor/api";
import { useFleetFeed } from "../monitor/fleet/useFleetFeed";
import { phrase } from "../locale";
import { useState, useEffect, useRef } from "react";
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
export function useConsole() {
  const [me, setMe] = useState<Account>(),
    [statusCode, recordStatus] = useState<number>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [rows, setRows] = useState<RecordItem[]>([]),
    [q, filter] = useState(""),
    [form, edit] = useState<Form>(),
    [output, show] = useState<Row>(),
    [mobile, menu] = useState(false),
    [last, setLast] = useState(0);
  const [, route = "", detail = ""] = location.pathname.split("/");
  const can = (p: string) =>
    me?.permissions.includes("admin") ||
    p.split(" ").some((k) => me?.permissions.includes(k));
  const pages = nav.filter(
    ([k, , p]) =>
      (k !== "alerts" || can("monitor")) &&
      (k !== "display-grants" || me?.display) &&
      can(p) &&
      (!me?.menus?.length || me.menus.includes(k)),
  );
  const [page, title, , , columns] =
    pages.find(([k]) => k === route) ?? pages[0] ?? nav[0];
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
  const generation = useRef(0);
  const refresh = async () => {
    const id = ++generation.current;
    setError("");
    if (!pages.length) return;
    try {
      const data = overview
        ? await monitoring.snapshot()
        : await resource(path, selected ? detail : "", location.search);
      if (generation.current !== id) return;
      if (page === "monitor" && selected && !data.some((r) => r.id === detail))
        throw Object.assign(new Error("Forbidden"), { status: 403 });
      setRows(data);
      setLast(Date.now());
    } catch (e) {
      if (generation.current !== id) return;
      if (overview) {
        setRows([]);
        recordStatus((e as { status?: number }).status);
        setLast(0);
      }
      setError(e instanceof Error ? e.message : String(e));
      if (!account.active()) setMe(undefined);
    }
  };
  const feed = useFleetFeed(
    me && page === "monitor" && !selected
      ? rows.map((row) => row.id).join("|")
      : "",
    setRows,
    setLast,
    refresh,
  );
  const run: Run = async (fn) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const r = await fn();
      if (r) show(result(r));
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (account.active())
      account
        .current()
        .then(setMe)
        .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(() => {
    if (me) {
      if (route && !nav.some(([k]) => k === route)) {
        setError(phrase("页面不存在"));
        return;
      }
      refresh();
    }
  }, [me]);

  useEffect(() => {
    if (!me || page !== "monitor") return;
    const update = () => {
      if (!document.hidden) refresh();
    };
    const timer = window.setInterval(update, 60000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [me, page]);
  const login = async (key: string) => {
    setBusy(true);
    try {
      setMe(await account.login(key));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return {
    me,
    statusCode,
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
    mobile,
    menu,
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
    logout: account.logout,
  };
}
