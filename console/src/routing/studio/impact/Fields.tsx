import { useState, type ReactNode } from "react";
import { Button as B } from "../../../ui/button";
import type { Impact } from "./references";
import type { Projection, Selection } from "./plan";
import type { Member } from "../../groups/schema";

export type Form = {
  impact: Impact;
  result: Projection;
  selection: Selection;
  update: (patch: Selection) => void;
};
export function targetName(impact: Impact, id: string) {
  return impact.all.find((x) => x.id === id)?.name || id || "待选择";
}
export function memberName(impact: Impact, m?: Member) {
  if (!m) return "无成员";
  if (m.kind === "group") return targetName(impact, m.groupId);
  if (m.kind === "builtin") return m.value;
  if (m.kind === "filter")
    return m.field === "region" ? m.include.join("、") : "动态匹配";
  return m.kind === "node" ? "节点 " + m.nodeId : "节点分组 " + m.group_id;
}
export function Destination({
  impact,
  label,
  value,
  pick,
  children,
  special = false,
}: {
  impact: Impact;
  label: string;
  value: string;
  pick: (id: string) => void;
  children?: ReactNode;
  special?: boolean;
}) {
  const options = (recommended: boolean) =>
    impact.choices
      .filter((x) => (x.id === "Default") === recommended)
      .map((x) => (
        <option value={x.id} key={x.id}>
          {x.name}
        </option>
      ));
  const recommended = options(true),
    others = options(false);
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => pick(e.target.value)}
    >
      <option value="" disabled>
        选择有效启用策略组
      </option>
      {children}
      {recommended.length > 0 && (
        <optgroup label="推荐策略组">{recommended}</optgroup>
      )}
      {others.length > 0 && (
        <optgroup label="其他启用策略组">{others}</optgroup>
      )}
      {special && (
        <optgroup label="特殊内置出口">
          <option value="DIRECT">DIRECT · 直连</option>
          <option value="REJECT">REJECT · 拒绝</option>
        </optgroup>
      )}
    </select>
  );
}
export function Modes({
  labels,
  second,
  choose,
}: {
  labels: [string, string];
  second: boolean;
  choose: (second: boolean) => void;
}) {
  return (
    <div className="policy-modes">
      {labels.map((label, i) => (
        <B
          key={label}
          variant="ghost"
          aria-pressed={second === !!i}
          onClick={() => choose(!!i)}
        >
          {label}
        </B>
      ))}
    </div>
  );
}
export function Limit({
  children,
  force,
}: {
  children: ReactNode[];
  force?: boolean;
}) {
  const [all, toggle] = useState(false);
  return (
    <>
      {all || force ? children : children.slice(0, 5)}
      {children.length > 5 && !force && (
        <B
          className="policy-more"
          variant="ghost"
          onClick={() => toggle(!all)}
          aria-expanded={all}
        >
          {all ? "收起" : "展开全部 " + children.length + " 项 ▸"}
        </B>
      )}
    </>
  );
}
export function Reveal({
  show,
  children,
}: {
  show: boolean;
  children: ReactNode;
}) {
  return (
    <div className="policy-reveal" data-open={show} inert={!show}>
      <div>{children}</div>
    </div>
  );
}
