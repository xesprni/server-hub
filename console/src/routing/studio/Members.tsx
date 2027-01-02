import { useState } from "react";
import { ArrowDown, ArrowUp, Star, X } from "lucide-react";
import type { Group as NodeGroup, NodeRow } from "../../network/data";
import { Button as B } from "../../ui/button";
import type { Spec } from "../model";
import { type Group, type Member, route, filter } from "../groups/schema";
import { move } from "./model";
import { Probes } from "./Probes";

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

export function Members({
  g,
  all,
  spec,
  groups,
  scope,
  caption,
  modify,
  coverage,
}: {
  g: Group;
  all: Group[];
  spec: Spec;
  groups: NodeGroup[];
  scope: NodeRow[];
  caption: (m?: Member) => string;
  modify: (part: Partial<Group>) => void;
  coverage?: number;
}) {
  const [source, tab] = useState(0);
  const mi = spec.client === "mihomo",
    auto = g.type !== "select";
  const members = (items: Member[]) =>
    modify({
      members: items,
      includeAll:
        g.includeAll &&
        items.length === 1 &&
        items[0].kind === "filter" &&
        items[0].mode === "regex",
    });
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

  return (
    <>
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
          {coverage !== undefined
            ? "预计覆盖 " + coverage + " 个在线节点"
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
    </>
  );
}
