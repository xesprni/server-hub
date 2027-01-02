import { useState } from "react";
import { Button as B } from "../ui/button";
import { Sheet, useAction, SearchBox, Regions } from "./Common";
import { type Group, type NodeRow, toggle, change } from "./data";
export const labels = [
  ["routing_plans", "分流方案"],
  ["subscriptions", "节点订阅"],
  ["commerce_plans", "MtCloud 套餐"],
] as const;
export const modes = {
  explicit: "显式成员",
  rule: "规则动态纳管",
  hybrid: "混合",
};
function References({ g }: { g: Partial<Group> }) {
  if (!g.references) return null;
  return (
    <section>
      <h3>引用关系</h3>
      {labels.map(([key, name]) => (
        <div className="nx-flow nx-ref" key={key}>
          <strong>
            {name} · {g.references![key].length}
          </strong>
          {g.references![key].map((r) => (
            <a
              key={r.id}
              href={
                key === "routing_plans"
                  ? "/routing?plan=" + r.id
                  : key === "subscriptions"
                    ? "/subscriptions/" + r.id
                    : "/commerce/plans?product=" + r.product_id
              }
            >
              {r.name}
              {r.policy_groups?.length
                ? " · " + r.policy_groups.join("、")
                : ""}
              {r.only && <span className="is-bad"> · 唯一来源</span>}
            </a>
          ))}
        </div>
      ))}
    </section>
  );
}
type Actions = { close: () => void; done: () => void };
export function GroupSheet({
  initial,
  nodes,
  close,
  done,
}: Actions & { initial: Partial<Group>; nodes: NodeRow[] }) {
  const [name, title] = useState(initial.name || ""),
    [slug, key] = useState(initial.slug || ""),
    [description, describe] = useState(initial.description || ""),
    [color, tint] = useState(initial.color || "#3b5bdb"),
    [mode, choose] = useState(initial.match_mode || "explicit"),
    [regions, pick] = useState(initial.rule_filter?.regions || []),
    [keyword, match] = useState(initial.rule_filter?.keyword || ""),
    [ids, select] = useState(initial.member_ids || []),
    [omit, exclude] = useState(initial.excluded_node_ids || []),
    [q, search] = useState(""),
    [filter, set] = useState("");
  const { busy, error, run } = useAction();
  const selected = (n: NodeRow) =>
    !omit.includes(n.id) &&
    ((mode !== "rule" && ids.includes(n.id)) ||
      (mode !== "explicit" &&
        (keyword || regions.length) &&
        (!regions.length || regions.includes(n.region_code)) &&
        n.name.toLowerCase().includes(keyword.toLowerCase())));
  const members = nodes.filter(selected);
  const options = [
    ...new Set([...nodes.map((n) => n.region_code), ...regions]),
  ].sort();
  const shown = nodes.filter(
    (n) =>
      n.name.toLowerCase().includes(q.toLowerCase()) &&
      (!filter ||
        filter === n.region_code ||
        (filter === "仅已选" && selected(n)) ||
        (filter === "未分组" && !n.groups.length) ||
        (filter === "在线" && n.online)),
  );
  function assign(nodes: NodeRow[], add: boolean) {
    const targets = nodes.map((n) => n.id);
    if (mode === "rule" && add) choose("hybrid");
    select(
      add
        ? [...new Set([...ids, ...targets])]
        : ids.filter((id) => !targets.includes(id)),
    );
    exclude(
      add
        ? omit.filter((id) => !targets.includes(id))
        : [...new Set([...omit, ...targets])],
    );
  }
  const counts = members.reduce<Record<string, number>>((out, n) => {
    out[n.region_code] = (out[n.region_code] || 0) + 1;
    return out;
  }, {});
  const save = () =>
    run(async () => {
      await change(
        "node-groups" + (initial.id ? "/" + initial.id : ""),
        {
          name,
          slug,
          description,
          color,
          match_mode: mode,
          rule_filter: { regions, keyword },
          member_ids: ids,
          excluded_node_ids: mode === "explicit" ? [] : omit,
          revision: initial.revision,
        },
        initial.id ? "PATCH" : "POST",
      );
      done();
    });
  return (
    <Sheet
      title={initial.id ? "编辑节点分组" : "新建节点分组"}
      close={close}
      footer={
        <>
          <span>已选 {members.length} 个节点</span>
          <div className="nx-flow">
            <B variant="ghost" data-dismiss>
              取消
            </B>
            <B
              disabled={
                busy ||
                !name.trim() ||
                !slug.trim() ||
                (mode !== "explicit" && !keyword.trim() && !regions.length)
              }
              onClick={save}
            >
              保存分组
            </B>
          </div>
        </>
      }
    >
      <div className="nx-grid">
        <label>
          分组名称
          <input value={name} onChange={(e) => title(e.target.value)} />
        </label>
        <label>
          分组标识
          <input
            disabled={!!initial.id}
            value={slug}
            placeholder="例如 pacific"
            onChange={(e) => key(e.target.value)}
          />
        </label>
      </div>
      <div className="nx-flow">
        <label>
          颜色
          <input
            className="nx-color"
            type="color"
            value={color}
            onChange={(e) => tint(e.target.value)}
          />
        </label>
        <label className="nx-grow">
          说明
          <input
            value={description}
            onChange={(e) => describe(e.target.value)}
          />
        </label>
      </div>
      <h3>成员纳管方式</h3>
      <div className="nx-flow">
        {(Object.keys(modes) as (keyof typeof modes)[]).map((k) => (
          <B
            variant="outline"
            aria-pressed={mode === k}
            key={k}
            onClick={() => {
              choose(k);
              if (k === "explicit") exclude([]);
              if (k === "rule") select([]);
            }}
          >
            {modes[k]}
          </B>
        ))}
      </div>
      {mode !== "explicit" && (
        <>
          <div className="nx-flow">
            {options.map((r) => (
              <button
                className="nx-tag"
                key={r}
                aria-pressed={regions.includes(r)}
                onClick={() => pick(toggle(regions, r))}
              >
                {r}
              </button>
            ))}
          </div>
          <label>
            名称关键词
            <input
              placeholder="地区与关键词同时匹配"
              value={keyword}
              onChange={(e) => match(e.target.value)}
            />
          </label>
        </>
      )}
      <div className="nx-row">
        <h3>命中 {members.length} 个节点</h3>
        <Regions counts={counts} />
      </div>
      <div className="nx-flow">
        <SearchBox hint="搜索节点" value={q} set={search} />
        <select
          aria-label="筛选节点"
          value={filter}
          onChange={(e) => set(e.target.value)}
        >
          <option value="">全部</option>
          {[...options, "在线", "仅已选", "未分组"].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <B variant="outline" onClick={() => assign(shown, true)}>
          全选筛选结果
        </B>
      </div>
      <div className="nx-scroll">
        {shown.map((n) => (
          <label key={n.id} className="nx-check">
            <input
              type="checkbox"
              checked={!!selected(n)}
              onChange={(e) => assign([n], e.target.checked)}
            />
            <span className="nx-tag">{n.region_code}</span>
            <b className="nx-grow">{n.name}</b>
            <span className={n.online ? "is-ok" : ""}>
              {n.online ? "在线" : "离线"}
            </span>
          </label>
        ))}
      </div>
      <References g={initial} />
      {error}
    </Sheet>
  );
}
export function Remove({
  g,
  groups,
  close,
  done,
}: Actions & { g: Group; groups: Group[] }) {
  const used = Object.values(g.ref_counts).some(Boolean);
  const [force, unbind] = useState(false),
    [to, pick] = useState(""),
    [confirm, type] = useState("");
  const { busy, error, run } = useAction();
  return (
    <Sheet
      title={used ? "删除影响与安全解绑引导" : "删除分组"}
      modal
      close={close}
      footer={
        <>
          <B variant="ghost" data-dismiss>
            取消
          </B>
          <B
            variant="destructive"
            disabled={busy || (used && (force ? confirm !== g.slug : !to))}
            onClick={() =>
              run(async () => {
                await change(
                  "node-groups/" + g.id,
                  {
                    revision: g.revision,
                    ...(used
                      ? force
                        ? { force_unbind: true }
                        : { migrate_to_group_id: +to }
                      : {}),
                  },
                  "DELETE",
                );
                done();
              })
            }
          >
            {used ? (force ? "解绑并删除" : "迁移并删除") : "确认删除"}
          </B>
        </>
      }
    >
      <p>删除「{g.name}」将移除分组关系，保留节点。</p>
      {used && (
        <>
          <References g={g} />
          <label className="nx-check">
            <input
              type="radio"
              checked={!force}
              onChange={() => unbind(false)}
            />
            迁移全部引用至替代分组
          </label>
          <select
            aria-label="替代分组"
            value={to}
            onChange={(e) => pick(e.target.value)}
            disabled={force}
          >
            <option value="">选择替代分组</option>
            {groups
              .filter((x) => x.id !== g.id)
              .map((x) => (
                <option value={x.id} key={x.id}>
                  {x.name}
                </option>
              ))}
          </select>
          <label className="nx-check">
            <input type="radio" checked={force} onChange={() => unbind(true)} />
            解绑引用后删除
          </label>
          {force && (
            <label className="is-bad">
              仅依赖该分组的订阅将失去节点。失去全部出口或首选变为拒绝的策略组会导致方案停用。输入{" "}
              {g.slug} 确认
              <input value={confirm} onChange={(e) => type(e.target.value)} />
            </label>
          )}
          {!!g.ref_counts.commerce_plans && (
            <p className="is-warn">
              受影响套餐会下架。范围不符或版本已过期的分流绑定会清除，请重新确认分流方案后再上架。
            </p>
          )}
        </>
      )}
      {error}
    </Sheet>
  );
}
