import { phrase } from "./locale";
import { createRoot } from "react-dom/client";
import {
  LogOut,
  RefreshCw,
  Layers,
  Plus,
  ChevronRight,
  PanelLeft,
} from "lucide-react";
import { useConsole } from "./hooks/useConsole";
import { Editor, Output } from "./forms";
import { forms } from "./forms-model";
import { Detail } from "./detail";
import { Records } from "./records";
import { Button } from "./ui/button";
import "./style.css";
import "./monitor.css";
import "./themes.css";
import "./ui/motion.css";
import { Loading } from "./ui/loading";
import { Appearance } from "./appearance";
import { Overview } from "./overview";
import type { Snapshot } from "./telemetry";
const logo = (
  <div className="brand">
    <Layers size={24} />
    Server Hub
  </div>
);
function App() {
  const {
    me,
    connected,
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
    next,
    login,
    logout,
  } = useConsole();
  if (!me)
    return (
      <main className="gate">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await login(String(new FormData(e.currentTarget).get("key")));
          }}
        >
          <div className="line">
            {logo}
            <Appearance />
          </div>
          <h1>{phrase("登录运维台")}</h1>
          <label>
            {phrase("个人访问密钥")}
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
            {phrase("登录")}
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
        <Button variant="ghost" onClick={logout}>
          <LogOut />
          {me.name} {phrase("退出")}
        </Button>
      </aside>
      <main>
        <header>
          <Button
            className="md:hidden"
            variant="ghost"
            aria-label={phrase("导航")}
            onClick={() => menu(!mobile)}
          >
            <PanelLeft />
          </Button>
          <a href={"/" + page}>{title}</a>
          {selected && (
            <>
              <ChevronRight size={15} />
              <strong className="crumb">{detail}</strong>
            </>
          )}
          {import.meta.env.VITE_DEMO === "1" && (
            <small className="demo">{phrase("本机演示数据")}</small>
          )}
          <span className="ml-auto">
            {connected && <i className="on" aria-label={phrase("实时")} />}
            {busy
              ? phrase("操作中…")
              : last
                ? phrase("更新于 ") + new Date(last).toLocaleTimeString()
                : phrase("未同步")}
          </span>
          <Appearance />
          <Button aria-label={phrase("刷新")} variant="ghost" onClick={refresh}>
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
                    title: phrase("调整汇总与保留周期"),
                    path: "/monitor-settings",
                    method: "PUT",
                    values: { window: 300, retention: 30 },
                  })
                }
              >
                {phrase("汇总与保留周期")}
              </Button>
            )}
            {page === "nodes" && can("nodes") && (
              <Button variant="outline" onClick={() => edit(forms.machines)}>
                {phrase("签发机器凭据")}
              </Button>
            )}
            {!selected &&
              add &&
              can(
                page === "hosts"
                  ? "admin"
                  : page === "artifacts"
                    ? "register"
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
          {error && (
            <p role="alert">
              {error}{" "}
              {page === "monitor" && (
                <Button variant="outline" onClick={refresh}>
                  {phrase("重试")}
                </Button>
              )}
            </p>
          )}
          {!pages.length ? (
            <p>{phrase("此账号尚未分配菜单权限。")}</p>
          ) : page === "monitor" && !rows.length && !error && !last ? (
            <Loading />
          ) : page === "monitor" && !selected ? (
            <Overview
              rows={rows as Snapshot[]}
              loading={!last && !error}
              error={error}
            />
          ) : selected && current ? (
            <Detail
              actor={me.name}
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
                <div className="actions">
                  {!!location.search && (
                    <Button variant="outline" onClick={() => history.back()}>
                      {phrase("返回上一页")}
                    </Button>
                  )}
                  {rows.length > 0 && (
                    <Button variant="ghost" onClick={next}>
                      {phrase("下一页")}
                    </Button>
                  )}
                </div>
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
