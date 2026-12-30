import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  Archive,
  Boxes,
  RadioTower,
  RefreshCw,
  ShieldCheck,
  KeyRound,
  Server,
  LogOut,
  Waypoints,
  ArrowLeftRight,
  Workflow,
  ScrollText,
  Layers,
  Plus,
  ChevronRight,
  PanelLeft,
} from "lucide-react";
import { type Row, request } from "./api";
import { Editor, forms, Output, type Form } from "./forms";
import { Detail } from "./detail";
import { Records } from "./records";
import { type Run } from "./host";
import { Button } from "./ui/button";
import "./style.css";
const nav = [
  ["hosts", "主机", "hosts", Server, "id grp os arch version seen policy"],
  ["upgrades", "探针升级", "upgrade", Archive, "id version hosts state step"],
  [
    "notifications",
    "通知中心",
    "monitor",
    Activity,
    "host source at status priority attempts delivered",
  ],
  [
    "quota-events",
    "配额提醒",
    "traffic",
    ArrowLeftRight,
    "subscription period_start used at",
  ],
  ["monitor", "监控与告警", "monitor", Activity, "id grp os seen"],
  [
    "releases",
    "发布与审批",
    "deploy approve exception",
    Workflow,
    "id scope actor artifact state cursor",
  ],
  ["artifacts", "制品", "register", Archive, "id scope actor event"],
  ["release-policies", "发布策略", "policy", Boxes, "scope rev settings"],
  [
    "nodes",
    "节点",
    "nodes",
    Waypoints,
    "id name grp address port enabled seen",
  ],
  [
    "subscriptions",
    "订阅",
    "subscriptions",
    RadioTower,
    "id name active expires up down quota",
  ],
  [
    "traffic",
    "流量",
    "traffic",
    ArrowLeftRight,
    "subscription node up down total reports unkeyed",
  ],
  ["roles", "角色", "admin", ShieldCheck, "name permissions groups"],
  ["grants", "运维账号", "admin", KeyRound, "name role enabled scope"],
  [
    "audit-events",
    "审计",
    "audit",
    ScrollText,
    "at actor action target result",
  ],
] as const;
const logo = (
  <div className="brand">
    <Layers size={24} />
    Server Hub
  </div>
);
function App() {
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
      const data = await request(
        path +
          (selected ? "/" + detail : page === "traffic" ? location.search : ""),
      );
      setRows(selected ? [data] : data);
      setLast(Date.now());
    } catch (e) {
      setError(String(e));
      if (!sessionStorage.getItem("session")) setMe(undefined);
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
    if (sessionStorage.getItem("session"))
      request("/me")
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
  if (!me)
    return (
      <main className="gate">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const key = String(new FormData(e.currentTarget).get("key"));
              const data = await request("/sessions", {}, "POST", key);
              sessionStorage.setItem("session", data.session);
              setMe(await request("/me"));
            } catch (e) {
              setError(String(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {logo}
          <h1>登录运维台</h1>
          <label>
            个人访问密钥
            <input
              type="password"
              name="key"
              autoComplete="current-password"
              required
              minLength={32}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <Button disabled={busy} className="w-full">
            登录
          </Button>
        </form>
      </main>
    );
  const visible = rows.filter((r) =>
    JSON.stringify(r).toLowerCase().includes(q.toLowerCase()),
  );
  const add = forms[page];
  return (
    <div className="shell">
      <aside className={mobile ? "open" : ""}>
        {logo}
        <nav>
          {pages.map(([k, n, , Icon]) => (
            <a
              key={k}
              href={"/" + k}
              aria-current={k === page ? "page" : undefined}
            >
              <Icon size={18} />
              {n}
            </a>
          ))}
        </nav>
        <Button
          variant="ghost"
          onClick={async () => {
            try {
              await request("/logout", {});
            } finally {
              sessionStorage.clear();
              location.assign("/");
            }
          }}
        >
          <LogOut />
          {me.name}　退出
        </Button>
      </aside>
      <main>
        <header>
          <Button
            className="md:hidden"
            variant="ghost"
            aria-label="导航"
            onClick={() => menu(!mobile)}
          >
            <PanelLeft />
          </Button>
          <a href={"/" + page}>{title}</a>
          {selected && (
            <>
              <ChevronRight size={15} />
              {detail}
            </>
          )}
          <span className="ml-auto">
            {busy
              ? "操作中…"
              : last
                ? "更新于 " + new Date(last).toLocaleTimeString()
                : "未同步"}
          </span>
          <Button aria-label="刷新" variant="ghost" onClick={refresh}>
            <RefreshCw />
          </Button>
        </header>
        <div className="workspace">
          <div className="line">
            <h1>{selected ? current?.name || current?.id || detail : title}</h1>
            {page === "monitor" && can("admin") && (
              <Button
                variant="outline"
                onClick={() =>
                  edit({
                    title: "调整汇总与保留周期",
                    path: "/monitor-settings",
                    method: "PUT",
                    values: { window: 300, retention: 30 },
                  })
                }
              >
                汇总与保留周期
              </Button>
            )}
            {page === "nodes" && can("nodes") && (
              <Button
                variant="outline"
                onClick={() =>
                  edit({ title: "签发机器凭据", path: "/machines", values: {} })
                }
              >
                签发机器凭据
              </Button>
            )}
            {!selected &&
              add &&
              can(
                page === "hosts"
                  ? "admin"
                  : page === "releases"
                    ? "deploy"
                    : pages.find((x) => x[0] === page)?.[2] || "admin",
              ) && (
                <Button disabled={busy} onClick={() => edit(add)}>
                  <Plus />
                  {add.title}
                </Button>
              )}
          </div>
          {error && <p role="alert">{error}</p>}
          {!pages.length ? (
            <p>此账号尚未分配菜单权限。</p>
          ) : selected && current ? (
            <Detail
              {...{ page, detail, current, busy, can, run, edit, path }}
            />
          ) : (
            !selected && (
              <>
                <Records
                  {...{
                    page,
                    title,
                    q,
                    filter,
                    visible,
                    columns,
                    can,
                    edit,
                    show,
                  }}
                />
              </>
            )
          )}
        </div>
      </main>
      {form && (
        <Editor
          form={form}
          close={() => edit(undefined)}
          done={(data) => {
            edit(undefined);
            show(data);
            refresh();
          }}
        />
      )}
      {output && (
        <Output
          data={output}
          close={() => show(undefined)}
          edit={(f) => {
            show(undefined);
            edit(f);
          }}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
