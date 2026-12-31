import { phrase } from "./locale";
import { createRoot } from "react-dom/client";
import { Plus } from "lucide-react";
import { Layout, Logo } from "./shell/Layout";
import { StatePanel } from "./ui/status";
import { useConsole } from "./hooks/useConsole";
import { Editor, Output } from "./forms";
import { forms } from "./forms-model";
import { Detail } from "./detail";
import { Records } from "./records";
import { Button } from "./ui/button";
import "./style.css";

import { Loading } from "./ui/loading";
import { Appearance } from "./appearance";
import { Overview } from "./overview";
import type { Snapshot } from "./telemetry";
function App() {
  const state = useConsole();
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
  } = state;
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
            <Logo />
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
    <>
      <Layout state={state}>
        {page !== "monitor" && (
          <div className="line">
            <h1>{selected ? current?.name || current?.id || detail : title}</h1>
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
        )}
        {error && (page !== "monitor" || !!rows.length) && (
          <p role="alert">{error}</p>
        )}
        {page === "monitor" && error && !rows.length ? (
          <StatePanel
            kind={state.statusCode === 403 ? "revoked" : "error"}
            code={state.statusCode}
            retry={refresh}
          />
        ) : !pages.length ? (
          <p>{phrase("此账号尚未分配菜单权限。")}</p>
        ) : page === "monitor" && !rows.length && !error && !last ? (
          <Loading />
        ) : page === "monitor" && !selected ? (
          <Overview
            rows={rows as Snapshot[]}
            loading={!last && !error}
            error={error}
            refresh={refresh}
            edit={edit}
            admin={can("admin")}
          />
        ) : selected && current ? (
          <Detail
            fleet={rows as Snapshot[]}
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
      </Layout>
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
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
