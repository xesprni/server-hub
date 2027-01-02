import { useState, type ComponentProps } from "react";
import { Panel } from "../Common";
import { Button } from "../../ui/button";
import { txt as t } from "../../locale";
import { Members } from "./Members";
import { labels } from "../model";

export function MemberList(props: ComponentProps<typeof Members>) {
  const { g, patch, groups, nodes, resolved } = props;
  const [open, set] = useState(false);
  const title = t("编辑有序成员", "Edit ordered members");
  return (
    <>
      <div className="pg-member-list">
        {g.members.map((m, i) => {
          const result = resolved?.members?.[i];
          const name =
            m.kind === "node"
              ? (nodes.find((n) => n.id === m.nodeId)?.name ??
                result?.values[0] ??
                t("节点不可见", "Unavailable node"))
              : m.kind === "group"
                ? (groups.find((v) => v.id === m.groupId)?.name ?? m.groupId)
                : m.kind === "builtin"
                  ? labels[m.value]
                  : m.kind === "node_group"
                    ? t("节点分组", "Node group") + " #" + m.group_id
                    : m.include.join(" / ") || t("全部节点", "All nodes");
          return (
            <div key={i} className="pg-member-row">
              <span>{i + 1}</span>
              <strong>{name}</strong>
              <small>
                {m.kind === "node"
                  ? t("手选节点", "Manual node")
                  : m.kind === "group"
                    ? t("子策略组", "Child group")
                    : m.kind === "filter"
                      ? t("动态筛选", "Dynamic filter")
                      : t("内置出口", "Built-in")}
              </small>
              <small>
                {result ? t("命中 ", "Matches ") + result.matched : "—"}
              </small>
            </div>
          );
        })}
      </div>
      <Button variant="outline" onClick={() => set(true)}>
        {patch ? title : t("查看成员详情", "Member details")}
      </Button>
      {open && (
        <Panel title={g.name} close={() => set(false)}>
          <div className="pg-work rt-stack">
            {patch && (
              <p>
                {t(
                  "调整会写入当前方案草稿。校验并保存方案后生效。",
                  "Changes stay in the plan draft until you validate and save it.",
                )}
              </p>
            )}
            <Members {...props} />
            <Button data-dismiss>{t("完成", "Done")}</Button>
          </div>
        </Panel>
      )}
    </>
  );
}
