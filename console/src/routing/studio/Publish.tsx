import { useState } from "react";
import { Button as B } from "../../ui/button";
import { change } from "../../network/data";
import { Sheet, useAction } from "../../network/Common";
import { type Timeline, type Diff, path } from "./model";
import { type Plan } from "../model";
import { nameOf } from "../groups/schema";
const fields: Record<string, string> = {
  upstream: "上游优先级",
  members: "成员",
  probe: "测速参数",
  type: "类型",
  target: "出口",
  disabled: "停用状态",
  value: "条件",
  proxyGroups: "策略组",
  rules: "本地覆盖",
  additions: "方案增补",
  policy: "规则顺序",
  sources: "规则源与目标",
  name: "方案名称",
  enabled: "启用状态",
  distribution: "客户端分发",
  node_group_ids: "限定节点分组",
  groupSubscription: "授权订阅",
  sniff: "嗅探",
  terminal: "兜底出口",
  adBlock: "广告拦截",
  rejectQuic: "拒绝 UDP 443",
};
const changes: Record<string, string> = {
  edit: "编辑",
  add: "新增",
  move: "移序",
  remove: "移除",
};
function display(field: string, v?: string | boolean) {
  if (typeof v !== "boolean") return String(v);
  const enabled = field === "enabled" ? v : !v;
  return enabled ? "启用中" : "已停用";
}
function Compare({ d, plan, current }: { d: Diff; plan: Plan; current: Plan }) {
  return (
    <>
      <h3>语义对比 · {d.changes.length} 项</h3>
      {!d.changes.length && <small>与当前生效版本一致</small>}
      {d.changes.map((c, i) => {
        const target =
          c.field === "terminal" ||
          c.field === "target" ||
          c.attributes?.includes("target");
        const label = (value: string | boolean | undefined, p: Plan) =>
          target &&
          typeof value === "string" &&
          !["DIRECT", "REJECT"].includes(value)
            ? nameOf(p.spec, value)
            : display(c.field, value);
        return (
          <div className="nx-flow" key={i}>
            <span className="nx-tag">{fields[c.field] || c.field}</span>
            <b>{c.name}</b>
            {changes[c.change || ""] || "修改"}
            {c.from != null &&
              c.to != null &&
              c.from !== c.to &&
              " #" + (c.from + 1) + " → #" + (c.to + 1)}
            {c.attributes?.map((x) => (
              <small key={x}>{fields[x] || x}</small>
            ))}
            {c.before != null &&
              label(c.before, current) + " → " + label(c.after, plan)}
          </div>
        );
      })}
      <p>
        规则冲突 · {d.previous_conflicts} → {d.conflicts.length}
      </p>
      <details open>
        <summary>
          {d.client === "mihomo" ? "Mihomo YAML" : "Shadowrocket CONF"} ·
          脱敏预览
        </summary>
        {d.preview ? (
          <pre>{d.preview}</pre>
        ) : (
          <p className="is-warn">
            暂时无法生成配置，请检查可用节点、上游和策略组。
          </p>
        )}
      </details>
    </>
  );
}
export function Publish({
  timeline,
  current,
  plan,
  diff,
  dirty,
  writable,
  save,
}: {
  timeline: Timeline;
  current: Plan;
  plan: Plan;
  diff?: Diff;
  dirty: boolean;
  writable: boolean;
  save: () => void;
}) {
  const [rollback, choose] = useState<{ version: number; d: Diff }>(),
    [confirm, ask] = useState(false);
  const { run, busy, error } = useAction(),
    base = path(current.id);
  const d = rollback?.d || diff;
  const apply = () =>
    run(async () => {
      if (!d || blocked) return;
      await change(base + (rollback ? "rollback" : "publish"), {
        confirmed: true,
        version: rollback?.version,
        revision: current.revision,
        draft_revision: timeline.draft?.revision || 0,
        draftUpdatedAt: timeline.draft?.updated_at ?? null,
        digest: d.digest,
        groupProof: d.groupProof,
        versions: d.versions,
      });
      location.assign("/routing?plan=" + current.id + "&tab=publish");
    });
  const blocked =
    !writable ||
    !d ||
    (!rollback && !d.changes.length) ||
    d.conflicts.length > 0 ||
    !["ready", "limited"].includes(d.health.state);
  return (
    <div className="st-publish">
      <section className="nx-card">
        <header className="nx-row">
          <h2>
            {plan.name} · v{current.revision}
          </h2>
          {dirty ? (
            <B disabled={!writable} onClick={save}>
              先保存草稿
            </B>
          ) : (
            <B
              onClick={() => ask(true)}
              disabled={busy || blocked || !timeline.draft}
            >
              应用生效
            </B>
          )}
        </header>
        {diff ? (
          <Compare d={diff} {...{ plan, current }} />
        ) : (
          <p>正在生成配置…</p>
        )}
        {!confirm && error}
      </section>
      <aside className="nx-card">
        <h2>发布历史</h2>
        {timeline.versions.map((v) => (
          <div key={v.revision} className="st-version">
            <div className="nx-row">
              <b>
                v{v.revision} · {v.name}
              </b>
              <small>{v.editor}</small>
            </div>
            <small>
              {v.published_at
                ? new Date(v.published_at).toLocaleString()
                : "初始版本"}{" "}
              {v.groups != null &&
                " · " + v.groups + " 组 / " + v.rules + " 条"}
            </small>
            {v.revision === current.revision ? (
              <span className="nx-tag is-ok">当前版本</span>
            ) : (
              <B
                variant="outline"
                disabled={!writable || busy || dirty}
                onClick={() =>
                  run(async () => {
                    const d = await change<Diff>(base + "diff", {
                      version: v.revision,
                    });
                    choose({ version: v.revision, d });
                    ask(true);
                  })
                }
              >
                对比并回滚
              </B>
            )}
          </div>
        ))}
      </aside>
      {confirm && d && (
        <Sheet
          title={rollback ? "回滚到 v" + rollback.version : "确认应用生效"}
          wide
          close={() => {
            ask(false);
            choose(undefined);
          }}
          footer={
            <>
              <B variant="ghost" data-dismiss>
                取消
              </B>
              <B disabled={blocked || busy} onClick={apply}>
                {rollback ? "确认回滚" : "确认发布"}
              </B>
            </>
          }
        >
          <p>将创建新修订版并更新关联订阅。发布后当前草稿会被清除。</p>
          {error}
          <Compare d={d} {...{ plan, current }} />
        </Sheet>
      )}
    </div>
  );
}
