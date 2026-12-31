import { useId, useState } from "react";
import { phrase, txt } from "../locale";
import { useQuery } from "../hooks/useQuery";
import { useAccess } from "../shell/Access";
import { QueryState } from "../ui/QueryState";
import { Input, NativeSelect } from "../ui/controls";
import { Button } from "../ui/button";
import { groupName } from "../monitor/fleet/locations";

type Group = { group: string; hosts?: number };
type Kind = "host" | "node";
function useDirectory(kind: Kind) {
  const { canOpen } = useAccess();
  const allowed = canOpen(kind === "host" ? "hosts" : "nodes");
  const [cursor, more] = useState(""),
    [prior, keep] = useState<Group[]>([]);
  const page = useQuery<(Group | string)[]>(
    allowed
      ? "/" +
          kind +
          "-groups" +
          (cursor ? "?after=" + encodeURIComponent(cursor) : "")
      : undefined,
  );
  const groups = prior.concat(
    (page.data ?? []).map((g) => (typeof g === "string" ? { group: g } : g)),
  );
  const last = groups.at(-1)?.group;
  const tools = allowed && (
    <>
      <QueryState state={page} />
      {page.data && !groups.length && (
        <small>{txt("暂无可选组", "No groups available")}</small>
      )}
      {last && last !== cursor && page.data?.length === 500 && (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            keep(groups);
            more(last);
          }}
        >
          {txt("加载更多组", "Load more groups")}
        </Button>
      )}
    </>
  );
  return { groups, tools, allowed };
}
const caption = ({ group, hosts }: Group) =>
  groupName(group) + (hosts === undefined ? "" : " (" + hosts + ")");

export function GroupFilter({
  kind,
  value,
  onChange,
  fallback = [],
}: {
  kind: Kind;
  value: string;
  onChange: (v: string) => void;
  fallback?: string[];
}) {
  const { groups, allowed, tools } = useDirectory(kind);
  const [search, find] = useState("");
  const all = allowed
    ? groups
    : Array.from(new Set(fallback), (group) => ({ group }));
  const title = kind === "host" ? phrase("主机组") : phrase("节点组");
  return (
    <>
      {all.length > 10 && (
        <Input
          type="search"
          aria-label={txt("搜索组", "Find group")}
          placeholder={title}
          onChange={(e) => find(e.target.value)}
        />
      )}
      <NativeSelect
        className="select filter-select"
        aria-label={title}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{phrase("全部分组")}</option>
        {all
          .filter(
            (g) =>
              g.group === value ||
              caption(g).toLowerCase().includes(search.trim().toLowerCase()),
          )
          .map((g) => (
            <option key={g.group} value={g.group}>
              {caption(g)}
            </option>
          ))}
      </NativeSelect>
      {tools}
    </>
  );
}
export function GroupField({
  kind,
  name,
  value,
  label,
}: {
  kind: Kind;
  name: string;
  value: unknown;
  label: string;
}) {
  const id = useId(),
    multi = Array.isArray(value);
  const { groups, tools } = useDirectory(kind);
  const [text, update] = useState(
    multi ? value.join(",") : String(value ?? ""),
  );
  const selected = text.split(/[,， ]+/).filter(Boolean);
  return (
    <fieldset className="directory">
      <label>
        {label}
        <Input
          name={name}
          list={multi ? undefined : id}
          required={!multi}
          value={text}
          placeholder={
            multi
              ? phrase("多项用逗号隔开")
              : txt("选择或输入新组", "Select or type a group")
          }
          onChange={(e) => update(e.target.value)}
        />
      </label>
      {multi ? (
        <div className="checks">
          {groups.map((g) => (
            <label key={g.group}>
              <input
                type="checkbox"
                checked={selected.includes(g.group)}
                onChange={(e) =>
                  update(
                    (e.target.checked
                      ? [...selected, g.group]
                      : selected.filter((k) => k !== g.group)
                    ).join(","),
                  )
                }
              />
              {caption(g)}
            </label>
          ))}
        </div>
      ) : (
        <datalist id={id}>
          {groups.map((g) => (
            <option key={g.group} value={g.group}>
              {caption(g)}
            </option>
          ))}
        </datalist>
      )}
      {tools}
    </fieldset>
  );
}
