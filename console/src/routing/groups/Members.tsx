import { useEffect, useState } from "react";
import { Trash2, Plus, ArrowRight, ChevronDown, ChevronUp } from "lucide-react";
import { txt as t } from "../../locale";
import { Badge, shift } from "../Common";
import { Button } from "../../ui/button";
import {
  filter,
  route,
  children,
  parents,
  uses,
  type Group,
  type Filter,
  type Member,
  type Resolved,
  type NodeOption,
  type Caps,
} from "./schema";
import { labels, type Spec } from "../model";

export function Chain({
  spec,
  current,
  pick,
  results,
}: {
  spec: Spec;
  current: Group;
  pick: (id: string) => void;
  results: Resolved[];
}) {
  const groups = spec.proxyGroups || [],
    before = parents(groups, current.id),
    after = children(current),
    refs = uses(spec, current.id);
  const chip = (id: string) => {
    const resolved = results.find((x) => x.id === id);
    return (
      <button
        className="pg-ref"
        type="button"
        key={id}
        onClick={() => pick(id)}
      >
        {groups.find((x) => x.id === id)?.name || id}
        {resolved && (
          <>
            {" "}
            · {t("深度", "Depth")} {resolved.depth}{" "}
            {resolved.ordered && " · " + resolved.ordered.length}
          </>
        )}
      </button>
    );
  };
  return (
    <div className="pg-chain">
      <div>
        <small>{t("上级组与规则引用", "Parents and rules")}</small>
        {before.map((g) => chip(g.id))}
        {refs.slice(0, 4).map((v, i) => (
          <code key={i}>{v}</code>
        ))}
        {refs.length > 4 && (
          <details>
            <summary>+ {refs.length - 4}</summary>
            {refs.slice(4).map((v, i) => (
              <code key={i}>{v}</code>
            ))}
          </details>
        )}
        {!before.length && !refs.length && <span>—</span>}
      </div>
      <div>
        <small>
          <ArrowRight size={13} />
          {t("当前策略组", "Current group")}
        </small>
        <strong>{current.name}</strong>
      </div>
      <div>
        <small>{t("直接嵌套", "Direct children")}</small>
        {[...new Set(after)].map(chip)}
        {!after.length && <span>—</span>}
      </div>
    </div>
  );
}
function Condition({
  clientOrder,
  item,
  set,
}: {
  clientOrder: boolean;
  item: Filter;
  set?: (item: Filter) => void;
}) {
  const [include, put] = useState(item.include.join("\n")),
    [exclude, omit] = useState(item.exclude.join("\n"));
  const lines = (v: string) =>
    v
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean);
  useEffect(() => {
    if (JSON.stringify(lines(include)) !== JSON.stringify(item.include))
      put(item.include.join("\n"));
    if (JSON.stringify(lines(exclude)) !== JSON.stringify(item.exclude))
      omit(item.exclude.join("\n"));
  }, [item.include, item.exclude]);
  return (
    <div className="pg-conditions">
      {set ? (
        <>
          <div className="pg-inline">
            <select
              value={item.field}
              aria-label={t("筛选字段", "Filter field")}
              onChange={(e) =>
                set({
                  ...item,
                  field: e.target.value as Filter["field"],
                  mode: "keyword",
                })
              }
            >
              <option value="name">{t("节点名称", "Node name")}</option>
              <option value="region">
                {t("地区 · 按名称推断", "Region · inferred from name")}
              </option>
            </select>
            {item.field === "name" && (
              <select
                aria-label={t("匹配方式", "Match mode")}
                value={item.mode}
                onChange={(e) =>
                  set({ ...item, mode: e.target.value as Filter["mode"] })
                }
              >
                <option value="keyword">{t("关键词", "Keyword")}</option>
                <option value="regex">
                  {t("受限正则", "Restricted regex")}
                </option>
              </select>
            )}
            <select
              aria-label={t("节点排序", "Node order")}
              value={item.sort}
              disabled={clientOrder && item.sort === "id-asc"}
              onChange={(e) =>
                set({ ...item, sort: e.target.value as Filter["sort"] })
              }
            >
              <option value="id-asc">
                {clientOrder
                  ? t("按客户端顺序", "Client order")
                  : t("编号升序", "ID ascending")}
              </option>
              <option value="name-asc">
                {t("名称正序", "Name ascending")}
              </option>
              <option value="name-desc">
                {t("名称倒序", "Name descending")}
              </option>
            </select>
          </div>
          <div className="pg-two">
            <label>
              {t("包含任一", "Include any")}
              <textarea
                rows={2}
                placeholder={t("留空包含全部", "All when empty")}
                value={include}
                onChange={(e) => {
                  put(e.target.value);
                  set({ ...item, include: lines(e.target.value) });
                }}
              />
            </label>
            <label>
              {t("排除任一", "Exclude any")}
              <textarea
                rows={2}
                value={exclude}
                onChange={(e) => {
                  omit(e.target.value);
                  set({ ...item, exclude: lines(e.target.value) });
                }}
              />
            </label>
          </div>
        </>
      ) : (
        <p>
          {item.field} · {item.mode} ·{" "}
          {clientOrder ? t("按客户端顺序", "Client order") : item.sort}
          <br />+ {item.include.join(" / ") || "*"} · −{" "}
          {item.exclude.join(" / ") || "—"}
        </p>
      )}
      <small>
        {item.field === "region"
          ? t(
              "按名称推断，可填 HK、TW、JP、SG、KR、US、Other",
              "Inferred labels · HK, TW, JP, SG, KR, US, Other",
            )
          : t(
              "每行一项，最多 16 项，每项 128 字符。排除优先。",
              "One per line, up to 16 × 128 characters. Exclusions take priority.",
            )}
      </small>
    </div>
  );
}
export function Members({
  groups,
  g,
  patch,
  nodes,
  cap,
  resolved,
}: {
  groups: Group[];
  g: Group;
  patch?: (v: Partial<Group>) => void;
  nodes: NodeOption[];
  cap: Caps["types"]["select"];
  resolved?: Resolved;
}) {
  const [kind, choose] = useState("node"),
    [key, select] = useState("");
  const options =
    kind === "node"
      ? nodes.map((n) => ({
          id: String(n.id),
          name: n.name + " · " + n.region,
          path: "",
        }))
      : kind === "group"
        ? groups
            .filter((child) => !child.disabled)
            .map((child) => {
              const chain = route(groups, child.id, g.id);
              return {
                id: child.id,
                name: child.name,
                path: chain.length
                  ? [g.id, ...chain]
                      .map((x) => groups.find((y) => y.id === x)?.name)
                      .join(" → ")
                  : "",
              };
            })
        : cap.builtins.map((k) => ({ id: k, name: k, path: "" }));
  const add = () => {
    let m: Member;
    if (kind === "node") m = { kind, nodeId: Number(key) };
    else if (kind === "group") m = { kind, groupId: key };
    else if (kind === "filter") m = filter();
    else
      m = {
        kind: "builtin",
        value: key as "DIRECT" | "REJECT" | "PASS" | "PROXY",
      };
    patch?.({ members: [...g.members, m] });
    select("");
  };
  const move = (i: number, d: number, el: HTMLElement) => {
    const rows = el.closest(".pg-members");
    if (i + d < 0 || i + d >= g.members.length) return;
    patch?.({ members: shift(g.members, i, d) });
    requestAnimationFrame(() =>
      rows?.querySelectorAll<HTMLElement>(".pg-member")[i + d]?.focus(),
    );
  };
  return (
    <>
      <div className="pg-members">
        {g.members.map((m, i) => {
          const row = resolved?.members?.[i];
          return (
            <div
              key={i + "-" + m.kind}
              className="pg-member"
              tabIndex={patch ? 0 : undefined}
              onKeyDown={(e) => {
                if (
                  patch &&
                  e.altKey &&
                  ["ArrowUp", "ArrowDown"].includes(e.key)
                ) {
                  e.preventDefault();
                  move(i, e.key === "ArrowUp" ? -1 : 1, e.currentTarget);
                }
              }}
            >
              <div className="rt-bar">
                <b>
                  {i + 1} ·{" "}
                  {m.kind === "node"
                    ? (patch
                        ? nodes.find((n) => n.id === m.nodeId)?.name
                        : row?.values[0]) ||
                      t("手选节点 · 不可见", "Manual node · unavailable")
                    : m.kind === "group"
                      ? groups.find((x) => x.id === m.groupId)?.name ||
                        m.groupId
                      : m.kind === "builtin"
                        ? labels[m.value]
                        : t("动态筛选", "Dynamic filter")}
                </b>
                {patch && (
                  <div className="rt-actions">
                    <button
                      disabled={!i}
                      aria-label={t("上移成员", "Move member up")}
                      onClick={(e) => move(i, -1, e.currentTarget)}
                    >
                      <ChevronUp size={16} />
                    </button>
                    <button
                      disabled={i === g.members.length - 1}
                      aria-label={t("下移成员", "Move member down")}
                      onClick={(e) => move(i, 1, e.currentTarget)}
                    >
                      <ChevronDown size={16} />
                    </button>
                    <button
                      aria-label={t("移除成员", "Remove member")}
                      onClick={() =>
                        patch({ members: g.members.filter((_, j) => i !== j) })
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                )}
              </div>
              {m.kind === "filter" && (
                <Condition
                  key={JSON.stringify([m.field, m.mode, m.sort])}
                  clientOrder={!!g.includeAll}
                  item={m}
                  set={
                    patch
                      ? (next) =>
                          patch({
                            members: g.members.map((old, j) =>
                              i === j ? next : old,
                            ),
                          })
                      : undefined
                  }
                />
              )}
              {row && (
                <div className="rt-actions">
                  <Badge tone={!row.matched ? "warn" : ""}>
                    {t("命中 ", "Matches ") + row.matched}
                  </Badge>
                  <small>{t("去重 ", "Duplicates ") + row.duplicates}</small>
                  <code>{row.values.join(" → ")}</code>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {patch && (
        <div className="pg-inline">
          <select
            value={kind}
            aria-label={t("成员类型", "Member kind")}
            onChange={(e) => {
              choose(e.target.value);
              select("");
            }}
          >
            <option value="node">{t("手选节点", "Manual node")}</option>
            <option value="filter">{t("动态筛选", "Dynamic filter")}</option>
            <option disabled={!cap.nested} value="group">
              {t("子策略组", "Child group")}
            </option>
            <option disabled={!cap.builtins.length} value="builtin">
              {t("内置出口", "Built-in")}
            </option>
          </select>
          {kind !== "filter" && (
            <select
              aria-label={t("选择成员", "Choose member")}
              disabled={!options.length}
              value={key}
              onChange={(e) => select(e.target.value)}
            >
              <option value="" disabled>
                {options.length
                  ? t("请选择", "Choose")
                  : t("暂无可用成员", "No eligible members")}
              </option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                  {o.path &&
                    t(" · 会形成环路 ", " · Would create a cycle ") + o.path}
                </option>
              ))}
            </select>
          )}
          {options.find((o) => o.id === key)?.path && (
            <strong role="alert" className="pg-danger">
              {t("阻止循环引用", "Cycle prevented")} ·{" "}
              {options.find((o) => o.id === key)?.path}
            </strong>
          )}
          <Button
            variant="outline"
            onClick={add}
            disabled={
              kind !== "filter" && !options.some((o) => !o.path && o.id === key)
            }
          >
            <Plus />
            {t("添加成员", "Add member")}
          </Button>
        </div>
      )}
      {resolved?.ordered && (
        <p className="rt-box">
          <b>
            {t("最终顺序", "Resolved order")} · {resolved.ordered.length}
          </b>
          <br />
          {resolved.ordered.join(" → ") ||
            t("空组，无法下发", "Empty group blocks delivery")}
        </p>
      )}
    </>
  );
}
