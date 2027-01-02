import { PolicyIndex } from "./PolicyIndex";
import { Members } from "./Members";
import { useState } from "react";
import { ArrowDown, ArrowUp, Copy, Trash2 } from "lucide-react";
import { Button as B } from "../../ui/button";
import { Sheet } from "../../network/Common";
import type { Group as NodeGroup, NodeRow } from "../../network/data";
import { type Zone, isRegion, move } from "./model";
import { type Group, type Member, templates, problem } from "../groups/schema";
import {
  inspect,
  references,
  toggleSpec,
  type Impact,
} from "./impact/references";
import { Status, Counts, Incoming } from "./impact/Controls";
import { ImpactDrawer } from "./impact/Drawer";
import type { useDraft } from "./impact/Draft";
import { newKey } from "../model";
type Props = Zone & {
  writes: ReturnType<typeof useDraft>;
  groups: NodeGroup[];
  nodes: NodeRow[];
  onRules: (id: string) => void;
};
export function Policies({
  plan,
  patch,
  diff,
  groups,
  nodes,
  onRules,
  writes,
}: Props) {
  const spec = plan.spec,
    all = spec.proxyGroups || templates(spec);
  const [id, pick] = useState(all[0]?.id),
    [q, search] = useState(""),
    [category, set] = useState("全部"),
    [dialog, open] = useState(""),
    [name, title] = useState(""),
    [review, reviewing] = useState<Impact>(),
    [expanded, expand] = useState(""),
    [warning, warn] = useState("");
  const g = all.find((x) => x.id === id) || all[0],
    index = all.indexOf(g);
  function save(rows: Group[]) {
    patch({ proxyGroups: rows, targets: {} });
  }
  const modify = (part: Partial<Group>) =>
    save(all.map((x) => (x === g ? { ...x, ...part } : x)));
  const invalid = (key: string) =>
    diff?.resolution?.errors.filter((x) => x.group === key) || [];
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
  const refs = references(spec);
  const details = (x: Group) => inspect(spec, all, x, refs, diff?.resolution);
  const info = details(g);
  const blocked = info.count;
  const reveal = () => expand(expanded === g.id ? "" : g.id);
  const unavailable = (group: Group) =>
    group.members.some(
      (m) =>
        m.kind === "group" &&
        !all.some((x) => x.id === m.groupId && !x.disabled),
    );
  const toggle = (i: Impact) => {
    if (i.state === "last" || writes.busy) return;
    writes.clear();
    warn("");
    if (i.state === "review") {
      reviewing(i);
      return;
    }
    if (i.g.disabled && unavailable(i.g)) {
      pick(i.g.id);
      warn(i.g.id);
      return;
    }
    void writes.commit(
      toggleSpec(i),
      "已" +
        (i.g.disabled ? "重新启用" : "停用") +
        "『" +
        i.g.name +
        "』（草稿）",
    );
  };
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
  return (
    <div className="st-columns">
      <PolicyIndex
        {...{
          all,
          g,
          invalid,
          live,
          details,
          toggle,
          pick,
          caption,
          save,
          q,
          search,
          category,
          set,
        }}
        create={() => {
          title("");
          open("新建策略组");
        }}
      />
      <div className="st-editor" key={g.id}>
        <header className="nx-row">
          <div className="nx-flow">
            <h2>{g.name}</h2>
            <span className="nx-tag">
              {isRegion(g.id) ? "地区节点池" : "业务场景"}
            </span>
            <Counts
              info={info}
              expand={() => (info.count ? reveal() : onRules(g.id))}
            />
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
            <Status {...{ info, toggle }} />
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
        <Incoming
          {...{ info, toggle, pick, onRules }}
          expanded={expanded === g.id}
          expand={reveal}
        />
        {warning === g.id && unavailable(g) && (
          <p className="is-warn" role="alert">
            请先在成员区移除失效子组，或重新启用对应的子组。
          </p>
        )}
        {invalid(g.id).map((x, i) => (
          <p className="is-bad" key={i}>
            {problem(x.code)} {x.path?.join(" → ")}
          </p>
        ))}
        <Members
          {...{ g, all, spec, groups, scope, caption, modify }}
          coverage={rows ? live(g.id).size : undefined}
        />
      </div>
      {review && (
        <ImpactDrawer
          snapshot={review}
          layout={diff?.resolution}
          plan={plan}
          writes={writes}
          close={() => reviewing(undefined)}
        />
      )}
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
                    ? !!blocked || all.length === 1 || info.state === "last"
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
              {info.state === "last"
                ? "方案至少需保留 1 个启用策略组。"
                : blocked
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
