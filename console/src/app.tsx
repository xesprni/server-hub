import { Access } from "./shell/Access";
import { lazyChunk } from "./ui/ChunkBoundary";
import { matches } from "./presentation/records";
import { StreamNotice } from "./ui/StreamNotice";

import { phrase, txt } from "./locale";
import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Plus } from "lucide-react";
import { Layout } from "./shell/Layout";
import { StatePanel } from "./ui/status";
import { useConsole, useSessionVersion } from "./hooks/useConsole";
import { forms } from "./forms-model";

import { Button } from "./ui/button";
import "./style.css";

import { Loading } from "./ui/loading";
import { Login } from "./shell/Login";

import type { Snapshot } from "./telemetry";
const Products = lazyChunk(
  "Products",
  () => import("./commerce/Products"),
  (m) => m.default,
);
const PayChannels = lazyChunk(
  "PayChannels",
  () => import("./commerce/PayChannels"),
  (m) => m.default,
);
const Customers = lazyChunk(
  "Operations",
  () => import("./commerce/Operations"),
  (m) => m.default,
);
const Workbench = lazyChunk(
  "HostWorkbench",
  () => import("./operations/HostWorkbench"),
  (m) => m.default,
);
const Channels = lazyChunk(
  "Channels",
  () => import("./governance/Channels"),
  (m) => m.default,
);
const Reports = lazyChunk(
  "Reports",
  () => import("./governance/Reports"),
  (m) => m.default,
);
const DisplayAccess = lazyChunk(
  "DisplayAccess",
  () => import("./governance/DisplayAccess"),
  (m) => m.DisplayAccess,
);
const Billing = lazyChunk(
  "Billing",
  () => import("./governance/Billing"),
  (m) => m.Billing,
);
const Alerts = lazyChunk(
  "Alerts",
  () => import("./governance/Alerts"),
  (m) => m.Alerts,
);
const Detail = lazyChunk(
  "detail",
  () => import("./detail"),
  (m) => m.Detail,
);
const Records = lazyChunk(
  "records",
  () => import("./records"),
  (m) => m.Records,
);
const Routing = lazyChunk(
  "Routing",
  () => import("./routing/Routing"),
  (m) => m.Routing,
);
const Overview = lazyChunk(
  "overview",
  () => import("./overview"),
  (m) => m.Overview,
);
const Editor = lazyChunk(
  "forms",
  () => import("./forms"),
  (m) => m.Editor,
  (p) => p.close(),
);
const Output = lazyChunk(
  "forms",
  () => import("./forms"),
  (m) => m.Output,
  (p) => p.close(),
);
const Network = lazyChunk(
  "Network",
  () => import("./network/Network"),
  (m) => m.Network,
);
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
        selected &&
          (page === "subscriptions" ? "#" + detail : current?.name || detail),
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
  const network =
    can("admin") &&
    !me.scope &&
    ["nodes", "subscriptions"].includes(page) &&
    state.canOpen("subscriptions") &&
    state.canOpen("nodes");
  return (
    <Access.Provider value={me}>
      <Layout state={state}>
        <StreamNotice feed={state.feed} />
        {!state.overview &&
          !network &&
          !(page === "hosts" && selected) &&
          !page.startsWith("routing") && (
            <div className="line">
              <h1>
                {selected
                  ? (page === "releases" ? txt("发布 #", "Release #") : "") +
                    (current?.name || current?.id || detail)
                  : state.view === "reports"
                    ? txt("原始报告明细", "Raw reports")
                    : state.view === "channels"
                      ? txt("通知渠道", "Channels")
                      : title}
              </h1>
              {page === "nodes" && state.canOpen("machines") && (
                <Button variant="outline" onClick={() => edit(forms.machines)}>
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
        ) : network && !selected ? (
          <Network
            page={page}
            refreshAt={last}
            edit={edit}
            show={show}
            key={JSON.stringify(me)}
          />
        ) : page === "commerce/plans" ? (
          <Products key={JSON.stringify(me)} refreshAt={last} />
        ) : page === "commerce/channels" ? (
          <PayChannels key={JSON.stringify(me)} refreshAt={last} />
        ) : page === "commerce/customers" ? (
          <Customers key={JSON.stringify(me)} refreshAt={last} />
        ) : !rows.length && !error && !last && !page.startsWith("routing") ? (
          <Loading />
        ) : state.overview && !rows.length ? (
          <StatePanel kind="empty" retry={refresh} />
        ) : state.view === "channels" ? (
          <Channels refreshAt={last} hosts={rows as Snapshot[]} />
        ) : state.view === "reports" ? (
          <Reports refreshAt={last} />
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
        ) : selected && current && (page === "hosts" || page === "monitor") ? (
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
    </Access.Provider>
  );
}
function SessionRoot() {
  const generation = useSessionVersion();
  return <App key={generation} />;
}
createRoot(document.getElementById("root")!).render(<SessionRoot />);
