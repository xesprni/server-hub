import { useMemo, useState } from "react";
import { GripVertical, Plus } from "lucide-react";
import { Button as B } from "../../ui/button";
import { SearchBox } from "../../network/Common";
import { isRegion, move } from "./model";
import { types, type Group, type Member } from "../groups/schema";
import type { Impact } from "./impact/references";
import { Caption, PolicySwitch } from "./impact/Controls";
export function PolicyIndex({
  all,
  reason,
  writable,
  g,
  invalid,
  live,
  details,
  toggle,
  pick,
  caption,
  save,
  create,
  q,
  search,
  category,
  set,
}: {
  q: string;
  category: string;
  search: (v: string) => void;
  set: (v: string) => void;
  all: Group[];
  reason: string;
  writable: boolean;
  g: Group;
  invalid: (id: string) => unknown[];
  live: Map<string, number>;
  details: Map<string, Impact>;
  toggle: (i: Impact) => void;
  pick: (id: string) => void;
  caption: (m?: Member) => string;
  save: (groups: Group[]) => void;
  create: () => void;
}) {
  const [drag, grab] = useState(-1);
  const blocks = useMemo(() => {
    const options = all.filter(
      (x) =>
        x.name.toLowerCase().includes(q.toLowerCase()) &&
        (category === "全部" ||
          (category === "异常" && (invalid(x.id).length || x.disabled)) ||
          (category === "地区节点池" && isRegion(x.id)) ||
          (category === "场景分流" && !isRegion(x.id)) ||
          (category === "自定义" && x.id.startsWith("custom-"))),
    );
    return [
      ["业务场景分流组", options.filter((x) => !isRegion(x.id))],
      ["地区节点池", options.filter((x) => isRegion(x.id))],
    ] as const;
  }, [all, category, q, invalid]);

  return (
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
                {items.map((x) => {
                  const item = details.get(x.id)!;
                  return (
                    <div
                      className={"st-item" + (x.id === g.id ? " chosen" : "")}
                      key={x.id}
                      draggable={writable}
                      onDragStart={() => grab(all.indexOf(x))}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        save(move(all, drag, all.indexOf(x)));
                        grab(-1);
                      }}
                    >
                      <GripVertical />
                      <button
                        className="policy-summary"
                        data-off={!!x.disabled}
                        onClick={() => pick(x.id)}
                      >
                        <span>
                          <b>{x.name}</b>
                          {x.disabled ? (
                            <small className="nx-tag">已停用</small>
                          ) : (
                            <small>{types[x.type]}</small>
                          )}
                        </span>
                        <Caption
                          info={item}
                          text={
                            invalid(x.id).length
                              ? "需检查"
                              : isRegion(x.id)
                                ? (live.get(x.id) ?? 0) + " 个在线节点"
                                : "首选 · " + caption(x.members[0])
                          }
                        />
                      </button>
                      <PolicySwitch
                        info={item}
                        toggle={toggle}
                        reason={reason}
                        writable={writable}
                      />
                    </div>
                  );
                })}
              </section>
            ),
        )}
      </div>
      <B
        variant="outline"
        disabled={!writable}
        onClick={() => {
          create();
        }}
      >
        <Plus />
        新建策略组
      </B>
    </aside>
  );
}
