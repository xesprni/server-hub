import { useId } from "react";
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
type Props = { info: Impact; toggle: (info: Impact) => void };
export function PolicySwitch({ info, toggle }: Props) {
  const { state, g } = info,
    locked = state === "last";
  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={!g.disabled}
        aria-disabled={locked}
        aria-label={
          (g.disabled ? "重新启用" : "停用") +
          "策略组 " +
          g.name +
          "，" +
          hint(info)
        }
        className="policy-switch"
        data-state={state}
        title={hint(info)}
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true });
          toggle(info);
        }}
      >
        <span className="policy-track">
          <span className="policy-switch-thumb" />
        </span>
      </button>
      {locked && (
        <span className="policy-hint" role="tooltip">
          {lastMessage}
        </span>
      )}
    </>
  );
}
export function Status({
  info,
  toggle,
  shortcut = false,
}: Props & { shortcut?: boolean }) {
  return (
    <>
      <B
        variant="ghost"
        className="policy-action"
        aria-disabled={info.state === "last"}
        title={hint(info)}
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true });
          toggle(info);
        }}
      >
        {shortcut && info.state === "review"
          ? "处理引用并停用…"
          : action[info.state]}
      </B>
      {info.state === "last" && (
        <span className="policy-hint" role="tooltip">
          {lastMessage}
        </span>
      )}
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
          <Status shortcut {...{ info, toggle }} />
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
