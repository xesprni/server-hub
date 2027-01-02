import { useState } from "react";
import { Plus, Copy, Trash2, Pencil, Users, ArrowUpRight } from "lucide-react";
import { Button as B } from "../ui/button";
import { NodeActions } from "./NodeActions";
import { forms, type Form } from "../forms-model";
import type { Row } from "../models";
import { change, mutate, toggle, type Store, type Group } from "./data";
import {
  useAction,
  Health,
  Regions,
  SearchBox,
  Tags,
  Dot,
  Summary,
} from "./Common";
import { GroupSheet, Remove, labels, modes } from "./GroupSheet";
type Props = {
  store: Store;
  group: boolean;
  reload: () => void;
  edit: (f: Form) => void;
  show: (r: Row) => void;
};
export function Nodes({ store, group, reload, edit, show }: Props) {
  const { directory, nodes } = store,
    groups = directory.items;
  const [q, search] = useState(""),
    [filter, set] = useState(
      new URLSearchParams(location.search).get("unassigned") === "true"
        ? "none"
        : "",
    ),
    [members, choose] = useState<number[]>([]),
    [draft, open] = useState<Partial<Group>>(),
    [remove, guard] = useState<Group>(),
    [target, pick] = useState<Pick<Group, "id" | "revision">>(),
    [list, asList] = useState(false);
  const { busy, run, error } = useAction();
  const matches = (s: string) =>
    s.toLowerCase().includes(q.trim().toLowerCase());
  const rows = nodes.filter(
    (n) =>
      matches(
        [n.name, n.region_code, n.address, n.groups.map((g) => g.name)].join(
          " ",
        ),
      ) &&
      (!filter ||
        (filter === "none"
          ? !n.revoked && !n.groups.length
          : n.groups.some((g) => g.id === +filter))),
  );
  const displayed = groups.filter((g) =>
    matches([g.name, g.slug, g.description].join(" ")),
  );
  const done = () => {
    open(undefined);
    guard(undefined);
    pick(undefined);
    choose([]);
    reload();
  };
  const batch = (add: boolean) =>
    run(async () => {
      if (!target) return;
      await change("node-groups/" + target.id + "/members/batch", {
        revision: target.revision,
        [add ? "add_node_ids" : "remove_node_ids"]: members,
      });
      done();
    });
  const enable = (enabled: boolean) =>
    run(async () => {
      try {
        for (const id of members) await mutate("/nodes/" + id, { enabled });
        choose([]);
      } finally {
        reload();
      }
    });
  return (
    <>
      <div className="nx-row">
        <h1>{group ? "节点分组管理" : "节点清单"}</h1>
        <div className="nx-flow">
          {group ? (
            <>
              <B variant="outline" onClick={() => asList(!list)}>
                {list ? "卡片视图" : "列表视图"}
              </B>
              <B onClick={() => open({})}>
                <Plus />
                新建节点分组
              </B>
            </>
          ) : (
            <>
              <B variant="outline" onClick={() => edit(forms.machines)}>
                签发机器凭据
              </B>
              <B
                onClick={() =>
                  edit({
                    ...forms.nodes,
                    nodeGroups: groups,
                    values: { ...forms.nodes.values, node_group_ids: [] },
                  })
                }
              >
                <Plus />
                添加节点
              </B>
            </>
          )}
        </div>
      </div>
      <Summary directory={directory} />
      <div className="nx-flow">
        <SearchBox
          value={q}
          set={search}
          hint={group ? "搜索分组名称、标识或说明" : "搜索节点名称、地区或地址"}
        />
        {!group && (
          <select
            aria-label="按分组筛选"
            value={filter}
            onChange={(e) => set(e.target.value)}
          >
            <option value="">全部分组</option>
            <option value="none">未分组</option>
            {groups.map((g) => (
              <option value={g.id} key={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {error}
      {group ? (
        <div className={"nx-cards record-table " + (list ? "as-list" : "")}>
          {displayed.map((g) => (
            <article key={g.id} className="nx-card">
              <header className="nx-row">
                <div>
                  <div className="nx-flow">
                    <Dot color={g.color} />
                    <h3>{g.name}</h3>
                    <code>{g.slug}</code>
                    <span className="nx-tag">{modes[g.match_mode]}</span>
                  </div>
                  <small>{g.description || "暂无说明"}</small>
                </div>
                <Health row={g} />
              </header>
              <Regions counts={g.region_counts} />
              <div className="nx-flow">
                {labels.map(([key, label]) => (
                  <button key={key} className="nx-tag" onClick={() => open(g)}>
                    {label} <b>{g.ref_counts[key]}</b>
                    {!!g.ref_counts[key] && <ArrowUpRight size={13} />}
                  </button>
                ))}
              </div>
              <footer className="nx-row">
                <B variant="outline" onClick={() => open(g)}>
                  <Users />
                  编排成员
                </B>
                <div className="nx-flow">
                  <B variant="ghost" onClick={() => open(g)}>
                    <Pencil />
                    编辑
                  </B>
                  <B
                    variant="ghost"
                    onClick={() =>
                      open({
                        ...g,
                        id: undefined,
                        revision: undefined,
                        slug: "",
                        name: g.name + " 副本",
                        references: undefined,
                      })
                    }
                  >
                    <Copy />
                    复制
                  </B>
                  <B
                    className="nx-danger"
                    variant="ghost"
                    onClick={() => guard(g)}
                  >
                    <Trash2 />
                    删除
                  </B>
                </div>
              </footer>
            </article>
          ))}
          {!displayed.length && <p>没有匹配的分组</p>}
        </div>
      ) : (
        <>
          {!!members.length && (
            <div className="nx-flow nx-strip">
              <b>已选 {members.length} 个节点</b>
              <select
                aria-label="目标分组"
                value={target?.id ?? ""}
                onChange={(e) =>
                  pick(groups.find((g) => g.id === Number(e.target.value)))
                }
              >
                <option value="">选择目标分组</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              <B disabled={!target || busy} onClick={() => batch(true)}>
                批量加入分组
              </B>
              <B
                variant="outline"
                disabled={!target || busy}
                onClick={() => batch(false)}
              >
                从分组移出
              </B>
              <B
                variant="outline"
                onClick={() => open({ member_ids: members })}
              >
                新建并加入分组
              </B>
              <B variant="ghost" disabled={busy} onClick={() => enable(true)}>
                批量启用
              </B>
              <B variant="ghost" disabled={busy} onClick={() => enable(false)}>
                批量停用
              </B>
              <B variant="ghost" onClick={() => choose([])}>
                取消选择
              </B>
            </div>
          )}
          <table className="nx-table record-table">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="选择筛选结果"
                    checked={
                      !!rows.length && rows.every((n) => members.includes(n.id))
                    }
                    onChange={(e) =>
                      choose(e.target.checked ? rows.map((n) => n.id) : [])
                    }
                  />
                </th>
                <th>节点 / 地区</th>
                <th>状态</th>
                <th>节点分组</th>
                <th>地址</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((n) => (
                <tr key={n.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={"选择 " + n.name}
                      checked={members.includes(n.id)}
                      onChange={() => choose(toggle(members, n.id))}
                    />
                  </td>
                  <td>
                    <div className="nx-flow">
                      <strong>{n.name}</strong>
                      <span className="nx-tag">{n.region_code}</span>
                    </div>
                  </td>
                  <td>
                    <span
                      className={
                        n.online_status === "online" ? "is-ok" : "is-warn"
                      }
                    >
                      ●{" "}
                      {n.revoked
                        ? "已撤销"
                        : !n.enabled
                          ? "已停用"
                          : n.online_status === "syncing"
                            ? "同步中"
                            : n.online
                              ? "在线"
                              : "离线"}
                    </span>
                  </td>
                  <td>
                    <Tags groups={n.groups} />
                  </td>
                  <td>
                    <code>
                      {n.address}:{n.port}
                    </code>
                  </td>
                  <td>
                    <NodeActions {...{ n, show, edit, groups }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <p>没有匹配的节点</p>}
        </>
      )}
      {draft && (
        <GroupSheet
          initial={draft}
          nodes={nodes.filter((n) => !n.revoked)}
          close={() => open(undefined)}
          done={done}
        />
      )}
      {remove && (
        <Remove
          g={remove}
          groups={groups}
          close={() => guard(undefined)}
          done={done}
        />
      )}
    </>
  );
}
