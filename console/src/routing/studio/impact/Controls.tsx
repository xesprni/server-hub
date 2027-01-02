import { useId, useEffect, useState } from "react";
import { ChevronDown, LockKeyhole } from "lucide-react";
import { Button as B } from "../../../ui/button";
import type { Impact } from "./references";
import { lastMessage } from "./plan";

const action = { off: "重新启用", free: "停用", last: "停用", review: "停用…" };
export function hint(i: Impact) {
  if (i.state === "last") return lastMessage;
  if (i.state === "review")
    return (
      "停用前检查引用（" +
      i.active +
      " 启用规则 · " +
      i.disabled +
      " 已停用规则 · " +
      i.parents.length +
      " 父组" +
      (i.isFinal ? " · 最终出口" : "") +
      "），支持一键改投"
    );
  return action[i.state] + "此策略组（写入草稿）";
}
type Props = {
  info: Impact;
  toggle: (i: Impact) => void;
  reason: string;
  writable: boolean;
};

function useControl({ info, toggle, reason, writable }: Props) {
  const locked = info.state === "last";
  const [pulse, show] = useState(0);
  useEffect(() => {
    if (!pulse) return;
    const timer = setTimeout(() => show(0), 2600);
    return () => clearTimeout(timer);
  }, [pulse]);
  const title = locked ? lastMessage : reason || hint(info);
  const control = {
    title,
    disabled: !writable,
    "aria-disabled": locked || !!reason,
    "data-state": info.state,
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
      e.currentTarget.focus({ preventScroll: true });
      if (locked) show((n) => n + 1);
      else if (!reason && writable) toggle(info);
    },
  };
  const tooltip = locked && (
    <span className="policy-hint" role="tooltip" data-pulse={!!pulse}>
      {lastMessage}
    </span>
  );
  return { control, tooltip };
}
export function PolicySwitch(props: Props) {
  const { control, tooltip } = useControl(props);
  const { g } = props.info;
  return (
    <>
      <button
        {...control}
        type="button"
        role="switch"
        aria-checked={!g.disabled}
        aria-label={
          (g.disabled ? "重新启用" : "停用") +
          "策略组 " +
          g.name +
          "，" +
          control.title
        }
        className="policy-switch"
      >
        <span className="policy-track">
          <span className="policy-switch-thumb" />
        </span>
      </button>
      {tooltip}
    </>
  );
}
export function Status({
  shortcut = false,
  ...props
}: Props & { shortcut?: boolean }) {
  const { control, tooltip } = useControl(props);
  const { state } = props.info;
  return (
    <>
      <B {...control} variant="ghost" className="policy-action">
        {shortcut && state === "review" ? "处理引用并停用…" : action[state]}
      </B>
      {tooltip}
    </>
  );
}
export function Counts({ info, expand }: { info: Impact; expand: () => void }) {
  return (
    <>
      <button className="nx-tag" onClick={expand}>
        {info.rules.length} 规则
      </button>
      <button className="nx-tag" onClick={expand}>
        {info.parents.length} 父组
      </button>
      {info.isFinal && <span className="nx-tag is-warn">最终出口</span>}
      {info.state === "last" && (
        <span className="nx-tag">
          <LockKeyhole size={12} />
          最后 1 个启用组
        </span>
      )}
      {info.g.disabled && <span className="nx-tag">已停用</span>}
    </>
  );
}
export function Incoming({
  info,
  reason,
  writable,
  toggle,
  pick,
  onRules,
  expanded,
  expand,
}: Props & {
  pick: (id: string) => void;
  onRules: (id: string) => void;
  expanded: boolean;
  expand: () => void;
}) {
  const id = useId();
  if (!info.count) return null;
  const { active, disabled, parents, rules, g, isFinal } = info;
  const first = parents.filter((p) => p.wasFirstChoice).length;
  return (
    <section className="policy-incoming">
      <div className="nx-row">
        <div className="nx-flow">
          入向引用：
          {isFinal && <span className="nx-tag is-warn">最终出口</span>}
          <button className="nx-id" onClick={() => onRules(g.id)}>
            {active} 启用规则{disabled > 0 && " (+" + disabled + " 已停用)"}
          </button>
          <button className="nx-id" onClick={expand}>
            {parents.length} 个父策略组{first > 0 && " · " + first + " 处首选"}
          </button>
        </div>
        <div className="nx-flow">
          <B
            variant="ghost"
            aria-expanded={expanded}
            aria-controls={id}
            onClick={expand}
          >
            {expanded ? "收起" : "展开"}明细 <ChevronDown size={13} />
          </B>
          <Status shortcut {...{ info, toggle, reason, writable }} />
        </div>
      </div>
      <div
        className="policy-reveal"
        id={id}
        data-open={expanded}
        inert={!expanded}
      >
        <div>
          <div className="nx-flow">
            {parents.map(({ parent, wasFirstChoice }) => (
              <button
                key={parent.id}
                className="nx-tag"
                onClick={() => pick(parent.id)}
              >
                {wasFirstChoice && "★ "}
                {parent.name}
                {parent.disabled && " · 已停用"} ↗
              </button>
            ))}
            {rules.map((r) => (
              <button
                className="nx-id"
                key={r.key}
                onClick={() => onRules(g.id)}
              >
                {r.label}
                {!r.enabled && " · 已停用"} ↗
              </button>
            ))}
            {isFinal && (
              <button className="nx-id" onClick={() => onRules(g.id)}>
                MATCH / FINAL ↗
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
export function Caption({ info, text }: { info: Impact; text: string }) {
  const { rules, parents, isFinal, state } = info;
  const extra =
    state === "review"
      ? (isFinal ? " · 最终出口" : "") +
        " · " +
        rules.length +
        " 规则 · " +
        parents.length +
        " 父组"
      : "";
  return (
    <small className="policy-caption" title={text + extra}>
      {text + extra}
    </small>
  );
}
