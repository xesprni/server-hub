import { useState, useEffect } from "react";
import { type Row } from "../api";
import { account, resource } from "../client/actions";
import { nav } from "../navigation";
import { type Run } from "../client/forms";
import { type Form } from "../client/forms";
export function useConsole() {
  const [me, setMe] = useState<Row>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [rows, setRows] = useState<Row[]>([]),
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
    ([k, , p]) => can(p) && (!me?.menus?.length || me.menus.includes(k)),
  );
  const [page, title, , , columns] =
    pages.find(([k]) => k === route) ?? pages[0] ?? nav[0];
  const path = "/" + (page === "monitor" ? "hosts" : page);
  const selected =
    detail &&
    /^[\w.-]+$/.test(detail) &&
    ["releases", "subscriptions", "hosts", "monitor"].includes(page);
  const current = rows[0];
  const refresh = async () => {
    setError("");
    if (!pages.length) return;
    try {
      const data = await resource(
        path,
        selected ? detail : "",
        page === "traffic" ? location.search : "",
      );
      setRows(selected ? [data] : data);
      setLast(Date.now());
    } catch (e) {
      setError(String(e));
      if (!account.active()) setMe(undefined);
    }
  };
  const run: Run = async (fn) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const r = await fn();
      if (r) show(r);
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (account.active())
      account
        .current()
        .then(setMe)
        .catch((e) => setError(String(e)));
  }, []);
  useEffect(() => {
    if (me) {
      if (route && !nav.some(([k]) => k === route)) {
        setError("页面不存在");
        return;
      }
      refresh();
    }
  }, [me]);

  const login = async (key: string) => {
    setBusy(true);
    try {
      setMe(await account.login(key));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  return {
    me,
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
    login,
    logout: account.logout,
  };
}
