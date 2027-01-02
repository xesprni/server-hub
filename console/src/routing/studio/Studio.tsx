import { Settings } from "./Settings";
import { useEffect, useState } from "react";
import { Plus, SlidersHorizontal, Check, AlertTriangle } from "lucide-react";
import { Button as B } from "../../ui/button";
import { Sheet, useAction } from "../../network/Common";
import {
  inventory,
  change,
  read,
  message,
  type Directory,
  type NodeRow,
} from "../../network/data";
import { type Plan, type Store, type Spec } from "../model";
import { routing } from "../transport";
import { type Tab, type Timeline, type Diff, path, equal } from "./model";
import { Policies } from "./Policies";
import { Rules } from "./Rules";
import { Publish } from "./Publish";
import { SourceStrip } from "../Sources";

import { DraftToast, useDraft } from "./impact/Draft";
import "./studio.css";
import "./impact/controls.css";
export function Studio({ store, current }: { store: Store; current: Plan }) {
  const [plan, set] = useState(current),
    [baseline, saved] = useState(current),
    [timeline, historyRows] = useState<Timeline>(),
    [result, preview] = useState<{ plan: Plan; diff: Diff }>(),
    [error, fail] = useState(""),
    [notice, note] = useState("");
  const first = new URLSearchParams(location.search).get("tab");
  const [tab, go] = useState<Tab>(
      first === "rules" || first === "publish" || first === "sources"
        ? first
        : "groups",
    ),
    [settings, show] = useState(false),
    [copy, duplicate] = useState(""),
    [filter, select] = useState(""),
    [alerts, conflicts] = useState(false);
  const [directory, groups] = useState<Directory>(),
    [nodes, pool] = useState<NodeRow[]>([]),
    [options, subs] = useState<{ id: number; name: string }[]>([]);
  const work = useAction(),
    base = path(current.id),
    spec = plan.spec,
    diff = result?.plan === plan ? result.diff : undefined;
  const patch = (delta: Partial<Spec>) =>
    set((prev) => ({ ...prev, spec: { ...prev.spec, ...delta } }));
  const dirty = !equal(plan, baseline),
    draft = timeline?.draft;
  useEffect(() => {
    const c = new AbortController();
    Promise.all([
      read<Timeline>(base + "history", c.signal),
      read<Directory>("node-groups", c.signal),
      inventory(c.signal),
      routing.eligible(current.group, c.signal),
    ])
      .then(([h, d, ns, allowed]) => {
        if (!c.signal.aborted) {
          const initial = h.draft?.body || current;
          historyRows(h);
          set(initial);
          saved(initial);
          groups(d);
          pool(ns.filter((n) => !n.revoked && n.enabled));
          subs(allowed);
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(message(e));
      });
    return () => c.abort();
  }, [base]);
  useEffect(() => {
    if (!timeline) return;
    const c = new AbortController();
    preview(undefined);
    fail("");
    const timer = setTimeout(
      () =>
        change<Diff>(base + "diff", { ...plan }, "POST", c.signal)
          .then((r) => {
            if (!c.signal.aborted) preview({ plan, diff: r });
          })
          .catch((e) => {
            if (!c.signal.aborted) fail("校验未完成 · " + message(e));
          }),
      280,
    );
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [plan, timeline, base]);
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty]);
  function jump(key: Tab, target = "", only = false) {
    select(target);
    conflicts(only);
    go(key);
    note("");
  }
  const writes = useDraft(plan, timeline, store.sources.write, (d) => {
    historyRows({ ...timeline!, draft: d });
    set(d.body);
    saved(d.body);
    note("");
  });
  const save = async () => {
    if (await writes.save()) note("草稿已保存，当前订阅保持原版本");
  };
  const count = diff?.conflicts.length || 0;
  const ready = diff && ["ready", "limited"].includes(diff.health.state);
  const tabs = [
    ["groups", "策略组编排", spec.proxyGroups?.length || 0],
    [
      "rules",
      "规则路由与冲突",
      spec.rules.length +
        spec.additions.length +
        (spec.policy?.order.length ??
          spec.sources.flatMap((x) => x.items).length) +
        1,
    ],
    ["sources", "关联规则源", spec.sources.length],
    ["publish", "对比与发布历史", "v" + current.revision],
  ] as const;
  const create = () =>
    work.run(async () => {
      const p = { ...plan, name: copy.trim(), id: 0, revision: 0 };
      const r = await routing.preview({ ...p, kind: "plan" });
      const result = await routing.save(p, r.versions, r.groupProof);
      location.assign("/routing?plan=" + result.id);
    });
  const zone = { plan, patch, diff, store };
  return (
    <div className="nx rt studio" inert={writes.busy} aria-busy={writes.busy}>
      <header className="nx-row rt-title">
        <div className="nx-flow">
          <h1>分流方案</h1>
          <select
            aria-label="切换分流方案"
            value={current.id}
            onChange={(e) => location.assign("/routing?plan=" + e.target.value)}
          >
            {store.plans.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <small>
            {plan.group} ·{" "}
            {spec.client === "mihomo" ? "Mihomo" : "Shadowrocket"}
          </small>
          <span className={"nx-tag " + (dirty || draft ? "is-warn" : "is-ok")}>
            {dirty
              ? "未保存"
              : draft
                ? "草稿 · " + (diff?.changes.length ?? "…") + " 项"
                : (current.enabled ? "已生效" : "已停用") +
                  " v" +
                  current.revision}
          </span>
          <B variant="ghost" onClick={() => show(true)}>
            <SlidersHorizontal />
            方案设置
          </B>
          <B variant="ghost" onClick={() => duplicate(plan.name + " 副本")}>
            <Plus />
            新建 / 复制
          </B>
        </div>
        <div className="nx-flow">
          <button
            className={"nx-tag " + (ready && !count ? "is-ok" : "is-warn")}
            onClick={() => jump("rules", "", true)}
          >
            {ready && !count ? (
              <Check size={14} />
            ) : (
              <AlertTriangle size={14} />
            )}
            {count
              ? count + " 项冲突"
              : ready
                ? "校验通过"
                : error
                  ? "校验失败"
                  : diff?.health.state === "pending"
                    ? "待同步"
                    : diff
                      ? "请检查"
                      : "校验中"}
          </button>
          <B
            variant="outline"
            onClick={save}
            disabled={
              !dirty ||
              !timeline ||
              work.busy ||
              writes.busy ||
              !store.sources.write
            }
          >
            保存草稿
          </B>
          <B onClick={() => jump("publish")}>预览与发布</B>
        </div>
      </header>
      <nav className="nx-tabs" aria-label="分流方案工作区">
        {tabs.map(([key, title, n]) => (
          <button
            key={key}
            aria-current={tab === key ? "page" : undefined}
            onClick={() => jump(key)}
          >
            {title}
            <span>{n}</span>
          </button>
        ))}
      </nav>
      {work.error}
      {writes.error && (
        <p className="is-bad" role="alert">
          {writes.error}
        </p>
      )}
      {writes.toast && (
        <DraftToast {...writes.toast} compare={() => jump("publish")} />
      )}
      {error && (
        <p role="alert" className="is-warn">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="nx-note">
          {notice}
        </p>
      )}
      {!timeline && !error && <p role="status">正在读取策略组与授权范围…</p>}
      {timeline &&
        tab === "groups" &&
        (spec.moduleExceptions ? (
          <div className="nx-card">
            广告拦截为独立模块。
            <a href={"/routing?tab=plans&plan=" + plan.id}>
              编辑例外和下发设置
            </a>
          </div>
        ) : (
          <Policies
            {...zone}
            writes={writes}
            groups={directory?.items || []}
            nodes={nodes}
            onRules={(id) => jump("rules", id)}
          />
        ))}
      {tab === "rules" && (
        <Rules
          {...zone}
          key={filter + alerts}
          target={filter}
          alerts={alerts}
        />
      )}
      {tab === "sources" && (
        <>
          <div className="nx-row">
            <h2>关联规则源 · {spec.sources.length}</h2>
            <a href="/routing/sources">管理上游规则源 ↗</a>
          </div>
          {store.sources.items
            .filter((s) => spec.sources.some((x) => x.id === s.id))
            .map((s) => (
              <section className="nx-card" key={s.id}>
                <SourceStrip
                  s={s}
                  history={() =>
                    location.assign("/routing?tab=history&source=" + s.id)
                  }
                  reload={store.reload}
                />
                <a href={"/routing?tab=catalog&source=" + s.id}>
                  浏览规则集 · {s.summary.counts.files}
                </a>
              </section>
            ))}
        </>
      )}
      {tab === "publish" && timeline && (
        <Publish {...{ timeline, plan, current, diff, dirty, save }} />
      )}
      {settings && (
        <Settings
          {...{ plan, set, patch, options, directory }}
          close={() => show(false)}
        />
      )}
      {copy !== "" && (
        <Sheet
          modal
          title="新建 / 复制方案"
          close={() => duplicate("")}
          footer={
            <>
              <a href="/routing?tab=plans&plan=new">从空白方案开始</a>
              <B onClick={create} disabled={work.busy || !copy.trim()}>
                复制并打开
              </B>
            </>
          }
        >
          <label>
            新方案名称
            <input
              value={copy.trim() ? copy : ""}
              onChange={(e) => duplicate(e.target.value || " ")}
            />
          </label>
          {work.error}
        </Sheet>
      )}
    </div>
  );
}
