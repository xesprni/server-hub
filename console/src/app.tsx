import { Access } from "./shell/Access";
const Workbench = lazy(() => import("./operations/HostWorkbench"));
const Channels = lazy(() => import("./governance/Channels"));
const Reports = lazy(() => import("./governance/Reports"));
import { lazy, Suspense } from "react";
const DisplayAccess = lazy(() =>
  import("./governance/DisplayAccess").then((m) => ({
    default: m.DisplayAccess,
  })),
);
const Billing = lazy(() =>
  import("./governance/Billing").then((m) => ({ default: m.Billing })),
);
const Alerts = lazy(() =>
  import("./governance/Alerts").then((m) => ({ default: m.Alerts })),
);
const Detail = lazy(() =>
  import("./detail").then((m) => ({ default: m.Detail })),
);
const Records = lazy(() =>
  import("./records").then((m) => ({ default: m.Records })),
);
const Routing = lazy(() =>
  import("./routing/Routing").then((m) => ({ default: m.Routing })),
);
const Overview = lazy(() =>
  import("./overview").then((m) => ({ default: m.Overview })),
);

import { matches } from "./presentation/records";
import { StreamNotice } from "./ui/StreamNotice";

import { phrase, txt } from "./locale";
import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Plus } from "lucide-react";
import { Layout } from "./shell/Layout";
import { StatePanel } from "./ui/status";
import { useConsole, useSessionVersion } from "./hooks/useConsole";
const Editor = lazy(() =>
  import("./forms").then((m) => ({ default: m.Editor })),
);
const Output = lazy(() =>
  import("./forms").then((m) => ({ default: m.Output })),
);
import { forms } from "./forms-model";

import { Button } from "./ui/button";
import "./style.css";

import { Loading } from "./ui/loading";
import { Login } from "./shell/Login";

import type { Snapshot } from "./telemetry";
function App() {
  const state = useConsole();
  const {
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
  } = state;
  useEffect(() => {
    if (!me)
      document.title = txt("Server Hub · 运维台", "Server Hub · Console");
    else if (state.denied)
      document.title = txt("无权访问此页面", "Access denied") + " · Server Hub";
    else if (!page.startsWith("routing"))
      document.title = [
        selected && (current?.name || detail),
        title,
        "Server Hub",
      ]
        .filter(Boolean)
        .join(" · ");
  }, [me, state.denied, page, selected, current?.name, detail, title]);
  if (!me) return <Login {...{ busy, error, login }} />;
  if (state.denied)
    return (
      <Layout state={state}>
        <section className="panel" role="alert">
          <h1>{txt("无权访问此页面", "Access denied")}</h1>
          <p>
            {txt(
              "当前账号没有此菜单或所需权限。",
              "This account does not have the required menu or permission.",
            )}
          </p>
          {pages[0] && (
            <a href={"/" + pages[0][0]}>
              {txt("前往", "Open")} {pages[0][1]}
            </a>
          )}
        </section>
      </Layout>
    );
  const visible = rows.filter((r) => matches(r, q, page));
  const add = forms[page];
  return (
    <Access.Provider value={me}>
      <Layout state={state}>
        <Suspense fallback={<Loading />}>
          <StreamNotice feed={state.feed} />
          {!state.overview &&
            !(page === "hosts" && selected) &&
            !page.startsWith("routing") && (
              <div className="line">
                <h1>
                  {selected
                    ? (page === "hosts"
                        ? txt("主机运维", "Host operations") + " · "
                        : "") + (current?.name || current?.id || detail)
                    : state.view === "reports"
                      ? txt("原始报告明细", "Raw reports")
                      : state.view === "channels"
                        ? txt("通知渠道", "Channels")
                        : title}
                </h1>
                {page === "nodes" && state.canOpen("machines") && (
                  <Button
                    variant="outline"
                    onClick={() => edit(forms.machines)}
                  >
                    {phrase("签发机器凭据")}
                  </Button>
                )}
                {!selected &&
                  page !== "display-grants" &&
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
          {error && !!rows.length && <p role="alert">{error}</p>}
          {state.feed.phase === "retry" ? (
            <Loading />
          ) : error && !rows.length ? (
            <StatePanel
              kind={state.statusCode === 403 ? "revoked" : "error"}
              code={state.statusCode}
              retry={refresh}
            />
          ) : !pages.length ? (
            <p>{phrase("此账号尚未分配菜单权限。")}</p>
          ) : !rows.length && !error && !last && !page.startsWith("routing") ? (
            <Loading />
          ) : state.overview && !rows.length ? (
            <StatePanel kind="empty" retry={refresh} />
          ) : state.view === "channels" ? (
            <Channels key={last} hosts={rows as Snapshot[]} />
          ) : state.view === "reports" ? (
            <Reports key={last} />
          ) : page.startsWith("routing") ? (
            <Routing
              sourcesOnly={page === "routing/sources"}
              refreshAt={last}
              key={JSON.stringify(me)}
              canOpenSubscriptions={state.canOpen("subscriptions")}
            />
          ) : page === "billing" ? (
            <Billing hosts={rows as Snapshot[]} />
          ) : page === "alerts" ? (
            <Alerts hosts={rows as Snapshot[]} />
          ) : page === "monitor" && !selected ? (
            <Overview
              rows={rows as Snapshot[]}
              refresh={refresh}
              edit={edit}
              admin={can("admin")}
            />
          ) : selected &&
            current &&
            (page === "hosts" || page === "monitor") ? (
            <Workbench
              {...{ current, page, run, edit, detail }}
              change={state.changeHostTab}
            />
          ) : selected && current ? (
            <Detail
              refresh={refresh}
              actor={me.name}
              canRoute={state.canOpen("routing") && !!can("routing")}
              {...{ page, detail, current, busy, can, run, edit, path }}
            />
          ) : (
            !selected && (
              <>
                {page === "display-grants" && (
                  <DisplayAccess {...{ rows, edit, run }} />
                )}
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
                  {page !== "display-grants" && rows.length > 0 && (
                    <Button variant="ghost" onClick={next}>
                      {phrase("下一页")}
                    </Button>
                  )}
                </div>
              </>
            )
          )}
        </Suspense>
      </Layout>
      <Suspense fallback={<Loading />}>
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
      </Suspense>
    </Access.Provider>
  );
}
function SessionRoot() {
  const generation = useSessionVersion();
  return <App key={generation} />;
}
createRoot(document.getElementById("root")!).render(<SessionRoot />);
