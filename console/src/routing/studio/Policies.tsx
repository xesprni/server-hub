import { Probes } from "./Probes";
import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  Plus,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { Button as B } from "../../ui/button";
import { SearchBox, Sheet } from "../../network/Common";
import type { Group as NodeGroup, NodeRow } from "../../network/data";
import { type Zone, isRegion, move } from "./model";
import {
  type Group,
  type Member,
  parents,
  route,
  templates,
  types,
  uses,
  filter,
  problem,
} from "../groups/schema";
import { newKey } from "../model";
type Props = Zone & {
  groups: NodeGroup[];
  nodes: NodeRow[];
  onRules: (id: string) => void;
};
const kinds = [
  "select",
  "url-test",
  "fallback",
  "load-balance",
  "DIRECT",
  "REJECT",
] as const;
const label = ["手动选择", "自动测速", "故障转移", "负载均衡", "直连", "拒绝"];
const primary = (g: Group) =>
  g.type === "select" &&
  g.members.length === 1 &&
  g.members[0].kind === "builtin" &&
  ["DIRECT", "REJECT"].includes(g.members[0].value)
    ? g.members[0].value
    : g.type;
export function Policies({ plan, patch, diff, groups, nodes, onRules }: Props) {
  const spec = plan.spec,
    all = spec.proxyGroups || templates(spec);
  const [id, pick] = useState(all[0]?.id),
    [q, search] = useState(""),
    [category, set] = useState("全部"),
    [dialog, open] = useState(""),
    [name, title] = useState(""),
    [source, tab] = useState(0),
    [drag, grab] = useState(-1);
  const g = all.find((x) => x.id === id) || all[0],
    index = all.indexOf(g),
    mi = spec.client === "mihomo";
  function save(rows: Group[]) {
    patch({ proxyGroups: rows, targets: {} });
  }
  const modify = (part: Partial<Group>) =>
    save(all.map((x) => (x === g ? { ...x, ...part } : x)));
  const members = (items: Member[]) =>
    modify({
      members: items,
      includeAll:
        g.includeAll &&
        items.length === 1 &&
        items[0].kind === "filter" &&
        items[0].mode === "regex",
    });
  const invalid = (key: string) =>
    diff?.resolution?.errors.filter((x) => x.group === key) || [];
  const options = all.filter(
    (x) =>
      x.name.toLowerCase().includes(q.toLowerCase()) &&
      (category === "全部" ||
        (category === "异常" && (invalid(x.id).length || x.disabled)) ||
        (category === "地区节点池" && isRegion(x.id)) ||
        (category === "场景分流" && !isRegion(x.id)) ||
        (category === "自定义" && x.id.startsWith("custom-"))),
  );
  const blocks = [
    ["业务场景分流组", options.filter((x) => !isRegion(x.id))],
    ["地区节点池", options.filter((x) => isRegion(x.id))],
  ] as const;
  const rows = diff?.resolution?.groups;
  const scope = nodes.filter(
    (n) =>
      !spec.node_group_ids?.length ||
      n.groups.some((t) => spec.node_group_ids!.includes(t.id)),
  );
  function live(key: string, seen = new Set<string>()): Set<number> {
    if (seen.has(key)) return new Set();
    seen.add(key);
    const selected = new Set<number>();
    for (const name of rows?.find((x) => x.id === key)?.ordered || []) {
      const child = all.find((x) => x.name === name);
      if (child) {
        for (const n of live(child.id, seen)) selected.add(n);
      } else {
        const n = scope.find((x) => x.online && x.name + "-" + x.id === name);
        if (n) selected.add(n.id);
      }
    }
    return selected;
  }
  function caption(m?: Member): string {
    if (!m) return "未选择";
    if (m.kind === "node_group")
      return groups.find((x) => x.id === m.group_id)?.name || "分组不可用";
    if (m.kind === "builtin") return m.value;
    if (m.kind === "group")
      return all.find((x) => x.id === m.groupId)?.name || m.groupId;
    if (m.kind === "node")
      return nodes.find((x) => x.id === m.nodeId)?.name || "不可用节点";
    return m.field === "region"
      ? m.include.join("、")
      : m.mode === "regex"
        ? "名称正则匹配"
        : "名称关键词";
  }
  const add = (item: Member, disabled = false) => {
    const exists = g.members.some(
      (x) => JSON.stringify(x) === JSON.stringify(item),
    );
    return (
      <B
        key={JSON.stringify(item)}
        variant="outline"
        disabled={exists || disabled}
        onClick={() => members([...g.members, item])}
      >
        {exists ? "已选" : "+"} {caption(item)}
      </B>
    );
  };
  const toggle = (x: Group) =>
    save(all.map((v) => (x === v ? { ...v, disabled: !v.disabled } : v)));
  const refs = uses(spec, g.id),
    blocked = refs.length + parents(all, g.id).length;
  const update = () => {
    if (dialog === "删除策略组") {
      save(all.filter((x) => x !== g));
      pick(all.find((x) => x !== g)?.id || "");
    } else if (dialog === "重命名策略组") {
      modify({ name: name.trim() });
    } else {
      const item: Group = {
        ...(dialog === "复制策略组"
          ? g
          : {
              type: "select",
              members: [{ kind: "builtin", value: "REJECT" }],
              probe: {},
            }),
        id: "custom-" + newKey(),
        name: name.trim(),
      };
      save([...all, item]);
      pick(item.id);
      set("全部");
      search("");
    }
    open("");
  };
  const auto = g.type !== "select";
  return (
    <div className="st-columns">
      <aside className="st-index">
        <SearchBox hint="搜索策略组" value={q} set={search} />
        <div className="nx-flow">
          {["全部", "场景分流", "地区节点池", "自定义", "异常"].map((t) => (
            <button
              key={t}
              className="nx-tag"
              aria-pressed={t === category}
              onClick={() => set(t)}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="st-list">
          {blocks.map(
            ([heading, items]) =>
              items.length > 0 && (
                <section key={heading}>
                  <h3>
                    {heading} · {items.length}
                  </h3>
                  {items.map((x) => (
                    <div
                      className={"st-item" + (x.id === g.id ? " chosen" : "")}
                      key={x.id}
                      draggable
                      onDragStart={() => grab(all.indexOf(x))}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        save(move(all, drag, all.indexOf(x)));
                        grab(-1);
                      }}
                    >
                      <GripVertical />
                      <button onClick={() => pick(x.id)}>
                        <span>
                          <b>{x.name}</b>
                          <small>{types[x.type]}</small>
                        </span>
                        <small className={invalid(x.id).length ? "is-bad" : ""}>
                          {invalid(x.id).length
                            ? "需检查"
                            : isRegion(x.id)
                              ? live(x.id).size + " 个在线节点"
                              : "首选 · " + caption(x.members[0])}
                        </small>
                      </button>
                      <input
                        aria-label={"启用 " + x.name}
                        role="switch"
                        type="checkbox"
                        checked={!x.disabled}
                        disabled={
                          !x.disabled &&
                          !!(
                            uses(spec, x.id).length + parents(all, x.id).length
                          )
                        }
                        onChange={() => toggle(x)}
                      />
                    </div>
                  ))}
                </section>
              ),
          )}
        </div>
        <B
          variant="outline"
          onClick={() => {
            title("");
            open("新建策略组");
          }}
        >
          <Plus />
          新建策略组
        </B>
      </aside>
      <div className="st-editor" key={g.id}>
        <header className="nx-row">
          <div className="nx-flow">
            <h2>{g.name}</h2>
            <span className="nx-tag">
              {isRegion(g.id) ? "地区节点池" : "业务场景"}
            </span>
            <button className="nx-id" onClick={() => onRules(g.id)}>
              被 {refs.length} 条规则引用 ↗
            </button>
          </div>
          <div className="nx-flow">
            <B
              variant="ghost"
              onClick={() => {
                title(g.name);
                open("重命名策略组");
              }}
            >
              重命名
            </B>
            <B
              variant="ghost"
              aria-label="复制策略组"
              onClick={() => {
                title(g.name + " 副本");
                open("复制策略组");
              }}
            >
              <Copy />
            </B>
            <B
              variant="ghost"
              aria-label="上移策略组"
              disabled={!index}
              onClick={() => save(move(all, index, index - 1))}
            >
              <ArrowUp />
            </B>
            <B
              variant="ghost"
              aria-label="下移策略组"
              disabled={index === all.length - 1}
              onClick={() => save(move(all, index, index + 1))}
            >
              <ArrowDown />
            </B>
            <B
              variant="ghost"
              onClick={() => toggle(g)}
              disabled={!!blocked && !g.disabled}
            >
              {g.disabled ? "启用" : "停用"}
            </B>
            <B
              variant="ghost"
              className="nx-danger"
              aria-label="删除策略组"
              onClick={() => open("删除策略组")}
            >
              <Trash2 />
            </B>
          </div>
        </header>
        {invalid(g.id).map((x, i) => (
          <p className="is-bad" key={i}>
            {problem(x.code)} {x.path?.join(" → ")}
          </p>
        ))}
        <h3>策略类型</h3>
        <div className="st-types">
          {kinds.map((k, i) => (
            <button
              key={k}
              className="nx-bin"
              aria-pressed={primary(g) === k}
              onClick={() => {
                if (k === "DIRECT" || k === "REJECT")
                  modify({
                    type: "select",
                    members: [{ kind: "builtin", value: k }],
                    includeAll: false,
                    probe: {},
                  });
                else
                  modify({
                    type: k,
                    probe: {},
                    members: g.members.filter(
                      (m) =>
                        k === "select" ||
                        (m.kind !== "builtin" && (mi || m.kind !== "group")),
                    ),
                  });
              }}
            >
              <b>{label[i]}</b>
              <small>{k}</small>
            </button>
          ))}
        </div>
        <div className="nx-row">
          <h3>成员与优先级 · {g.members.length}</h3>
          <span className="is-ok">
            {rows
              ? "预计覆盖 " + live(g.id).size + " 个在线节点"
              : "计算覆盖中…"}
          </span>
        </div>
        <div className="st-picker">
          <div className="nx-flow">
            {["节点分组", "地区标签", "嵌套策略组", "显式节点与内置出口"].map(
              (s, i) => (
                <B
                  key={i}
                  variant="ghost"
                  aria-pressed={source === i}
                  onClick={() => tab(i)}
                >
                  {s}
                </B>
              ),
            )}
          </div>
          <div className="nx-flow st-choices">
            {source === 0 &&
              groups.map((gr) => add({ kind: "node_group", group_id: gr.id }))}
            {source === 1 &&
              [
                ...new Set([
                  ...scope.map((n) => n.region_code),
                  "HK",
                  "TW",
                  "JP",
                  "SG",
                  "KR",
                  "US",
                  "DE",
                  "Other",
                ]),
              ].map((code) =>
                add({ ...filter(), field: "region", include: [code] }),
              )}
            {source === 2 &&
              all
                .filter((x) => x !== g)
                .map((x) =>
                  add(
                    { kind: "group", groupId: x.id },
                    !!x.disabled ||
                      !!route(all, x.id, g.id).length ||
                      (!mi && auto),
                  ),
                )}
            {source === 3 && (
              <>
                {(["DIRECT", "REJECT", mi ? "PASS" : "PROXY"] as const).map(
                  (value) => add({ kind: "builtin", value }, auto),
                )}
                {!spec.groupSubscription && (
                  <small>在方案设置中绑定授权订阅后可选单个节点。</small>
                )}
                {scope.map((n) =>
                  add({ kind: "node", nodeId: n.id }, !spec.groupSubscription),
                )}
              </>
            )}
            {!groups.length && source === 0 && (
              <a href="/nodes?tab=groups">创建节点分组 ↗</a>
            )}
          </div>
        </div>
        <div className="st-members">
          {g.members.map((m, i) => (
            <div className="nx-row" key={i}>
              <div className="nx-flow">
                <small>{i + 1}</small>
                <b>{caption(m)}</b>
                {!i && <span className="nx-tag is-ok">首选</span>}
                <small>
                  {m.kind === "node_group"
                    ? "节点分组"
                    : m.kind === "filter"
                      ? "动态匹配"
                      : m.kind === "group"
                        ? "嵌套组"
                        : m.kind === "builtin"
                          ? "内置出口"
                          : "单节点"}
                </small>
              </div>
              <div className="nx-flow">
                {(
                  [
                    ["设为首选", Star, 0],
                    ["上移", ArrowUp, i - 1],
                    ["下移", ArrowDown, i + 1],
                  ] as const
                ).map(([text, Icon, to]) => (
                  <B
                    key={text}
                    variant="ghost"
                    aria-label={text + " " + caption(m)}
                    disabled={to === i || to < 0 || to >= g.members.length}
                    onClick={() => members(move(g.members, i, to))}
                  >
                    <Icon />
                  </B>
                ))}
                <B
                  variant="ghost"
                  aria-label={"移除 " + caption(m)}
                  onClick={() => members(g.members.filter((_, j) => j !== i))}
                >
                  <X />
                </B>
              </div>
            </div>
          ))}
        </div>
        <Probes {...{ g, mi, modify }} />
      </div>
      {dialog && (
        <Sheet
          modal
          title={dialog}
          close={() => open("")}
          footer={
            <>
              <B variant="ghost" data-dismiss>
                取消
              </B>
              <B
                disabled={
                  dialog === "删除策略组"
                    ? !!blocked || all.length === 1
                    : !name.trim() ||
                      all.some((x) => x.name === name.trim() && x !== g)
                }
                onClick={update}
              >
                确认
              </B>
            </>
          }
        >
          {dialog === "删除策略组" ? (
            <p>
              {blocked
                ? "请先移除 " + blocked + " 处规则或嵌套引用。"
                : "确认删除「" + g.name + "」？"}
            </p>
          ) : (
            <label>
              策略组名称
              <input value={name} onChange={(e) => title(e.target.value)} />
            </label>
          )}
        </Sheet>
      )}
    </div>
  );
}
