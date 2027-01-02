import type { Group, Resolved } from "../../groups/schema";
import type { NodeRow } from "../../../network/data";
import type { Plan } from "../../model";

export function blockReason(
  writable: boolean,
  dirty: boolean,
  current: boolean,
) {
  if (!writable) return "当前账号无权修改分流草稿。";
  if (!current) return "方案版本已变化，请先核对最新版本。";
  return dirty ? "请先保存草稿或放弃未保存的编辑，再操作策略组开关。" : "";
}

export function canUndo(
  plan: Plan,
  revision: number,
  receipt?: { after: Plan; revision: number },
) {
  return receipt?.after === plan && receipt.revision === revision;
}

// Compute reachability per root. Do not cache partial paths of a cycle.
export function liveCounts(
  groups: Group[],
  rows: Resolved[] | undefined,
  nodes: NodeRow[],
) {
  const children = new Map(groups.map((g) => [g.name, g.id]));
  const online = new Map(
    nodes.filter((n) => n.online).map((n) => [n.name + "-" + n.id, n.id]),
  );
  const order = new Map(rows?.map((row) => [row.id, row.ordered ?? []]));
  const counts = new Map<string, number>();
  for (const g of groups) {
    const seen = new Set<string>(),
      ids = new Set<number>(),
      todo = [g.id];
    while (todo.length) {
      const id = todo.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const name of order.get(id) ?? []) {
        const child = children.get(name);
        if (child) todo.push(child);
        else if (online.has(name)) ids.add(online.get(name)!);
      }
    }
    counts.set(g.id, ids.size);
  }
  return counts;
}
