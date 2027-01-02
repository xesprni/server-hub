import type { Group, Member } from "../../groups/schema";
import { first, isChild, redirect, type Impact } from "./references.ts";

export type Selection = {
  final?: string;
  rules?: string;
  individual?: Record<string, string | null>;
  parents?: string | null;
  overrides?: Record<string, string | null>;
  confirmed?: boolean;
};
export const lastMessage =
  "方案至少需保留 1 个启用策略组，请先启用其他组后再停用。";
type Block = { code: string; group?: string; message: string };
const builtin = (value: string) => value === "DIRECT" || value === "REJECT";
const reject = (m?: Member) => m?.kind === "builtin" && m.value === "REJECT";

// As in domain/proxy/graph.rs, every definition is a root (including
// disabled groups), and a leaf has depth 1. Keep witnesses for inline errors.
function graphErrors(groups: Group[], changed: Set<string>, errors: Block[]) {
  const graph = new Map(groups.map((x) => [x.id, x]));
  const done = new Map<string, string[] | null>();
  const trail: string[] = [];
  function report(code: string, path: string[]) {
    const affected = path.filter((x) => changed.has(x));
    for (const group of new Set(affected.length ? affected : [path[0]])) {
      if (errors.some((e) => e.code === code && e.group === group)) continue;
      const name = graph.get(group)?.name || group;
      const why = code === "cycle" ? "形成循环引用" : "嵌套深度超过 8 层";
      errors.push({
        code,
        group,
        message:
          "『" +
          name +
          "』" +
          why +
          "，请改选其他替代组。" +
          path.map((x) => graph.get(x)?.name || x).join(" → "),
      });
    }
  }
  function visit(id: string): string[] | null {
    if (done.has(id)) return done.get(id)!;
    const loop = trail.indexOf(id);
    if (loop >= 0) {
      report("cycle", [...trail.slice(loop), id]);
      return null;
    }
    const g = graph.get(id);
    if (!g) {
      errors.push({
        code: "missing-child",
        group: trail.at(-1),
        message: "嵌套策略组不存在，请核对成员。",
      });
      return null;
    }
    trail.push(id);
    let path: string[] | null = [id];
    for (const m of g.members) {
      if (m.kind !== "group") continue;
      if (
        !g.disabled &&
        graph.get(m.groupId)?.disabled &&
        !errors.some((e) => e.code === "parent-required" && e.group === id)
      )
        errors.push({
          code: "disabled-child",
          group: id,
          message: "『" + g.name + "』仍引用已停用的子组。",
        });
      const child = visit(m.groupId);
      if (!child) path = null;
      else if (path && child.length >= path.length) path = [id, ...child];
    }
    if (path && path.length > 8) {
      report("depth-exceeded", path);
      path = null;
    }
    trail.pop();
    done.set(id, path);
    return path;
  }
  for (const id of graph.keys()) visit(id);
}

export function project(impact: Impact, selection: Selection) {
  const { s, g, all, choices, rules, parents, isFinal, layout } = impact;
  const blockingErrors: Block[] = [];
  if (impact.state === "last")
    blockingErrors.push({ code: "last-enabled-group", message: lastMessage });
  const valid = (id: string) => choices.some((x) => x.id === id);
  const finalChange = isFinal ? selection.final || "" : undefined;
  const recommended =
    finalChange && valid(finalChange)
      ? finalChange
      : choices.find((x) => x.id === "Default")?.id || "";
  const batch = selection.rules ?? recommended;
  const replacement =
    selection.parents === undefined
      ? parents.some(({ parent }) => parent.id === recommended)
        ? ""
        : recommended
      : selection.parents;
  const ruleUpdates = rules.map((r) => {
    const picked = selection.individual?.[r.key];
    const linked = !!r.linked && isFinal && r.target === s.terminal;
    const next = linked ? finalChange! : picked === undefined ? batch : picked;
    return { ...r, linked, next };
  });
  const direct = ruleUpdates.filter((r) => r.next === "DIRECT").length;

  if (isFinal && !valid(finalChange!) && !builtin(finalChange!))
    blockingErrors.push({
      code: "final-required",
      message: "请选择替代最终出口。",
    });
  if (
    ruleUpdates.some(
      (r) =>
        !r.linked &&
        (r.next === null ? !r.optional : !valid(r.next) && !builtin(r.next)),
    )
  )
    blockingErrors.push({
      code: "rule-required",
      message: "请为所有保留的规则选择有效目标。",
    });
  const parentUpdates = parents.map((info) => {
    const { parent, primary } = info;
    const { id, name } = parent;
    const override =
      selection.overrides && Object.hasOwn(selection.overrides, id)
        ? selection.overrides[id]
        : undefined;
    const next = override === undefined ? replacement : override;
    const block = (code: string, message: string) =>
      blockingErrors.push({ group: id, code, message });
    let found = false,
      deduplicated = false;
    const members: Member[] = [];
    for (const m of parent.members) {
      const removing = isChild(m, g.id);
      if (removing && next === null) continue;
      if (next && (removing || isChild(m, next))) {
        if (found) {
          deduplicated = true;
          continue;
        }
        found = true;
        members.push({ kind: "group", groupId: next });
      } else members.push(m);
    }
    const newFirstChoice = first(parent, members, layout);
    if (next !== null && !valid(next))
      block(
        "parent-required",
        "请为『" + name + "』选择有效替代组或剔除成员。",
      );
    else if (!members.length || (!newFirstChoice && !parent.includeAll))
      block(
        "empty-group",
        "剔除后『" +
          name +
          "』将无任何剩余成员（禁止空组），请改为替换为有效替代组。",
      );
    else if (
      (reject(newFirstChoice) && !reject(primary)) ||
      (reject(members[0]) && !reject(parent.members[0]))
    )
      block(
        "reject-becomes-primary",
        "此操作会使 REJECT 成为『" +
          name +
          "』的新首选出口，可能导致流量被意外拦截！请改用有效替代组替换。",
      );
    else if (
      next &&
      s.client === "shadowrocket" &&
      parent.type !== "select" &&
      !parent.disabled
    )
      block("nested-automatic", "此客户端仅允许手动选择组嵌套，请从父组剔除。");
    return { ...info, members, newFirstChoice, deduplicated, next };
  });
  const straight = (m?: Member) =>
    m?.kind === "builtin" && m.value === "DIRECT";
  const directParents = parentUpdates.filter(
    ({ parent, members, primary, newFirstChoice }) =>
      (straight(newFirstChoice) && !straight(primary)) ||
      (straight(members[0]) && !straight(parent.members[0])) ||
      parent.members.some(
        (m, i) =>
          isChild(m, g.id) &&
          straight(members[i]) &&
          !straight(parent.members.filter((m) => !isChild(m, g.id))[i]),
      ),
  ).length;
  const needsConfirmation =
    direct > 0 || finalChange === "DIRECT" || directParents > 0;
  if (needsConfirmation && !selection.confirmed)
    blockingErrors.push({
      code: "confirm-direct",
      message: "请确认将流量改为直连。",
    });
  const changed = new Map(parentUpdates.map((x) => [x.parent.id, x.members]));
  const proxyGroups = all.map((x) =>
    x === g
      ? { ...x, disabled: true }
      : changed.has(x.id)
        ? { ...x, members: changed.get(x.id)! }
        : x,
  );
  graphErrors(proxyGroups, new Set(changed.keys()), blockingErrors);
  const spec = {
    ...redirect(s, ruleUpdates),
    targets: {},
    proxyGroups,
    terminal: finalChange ?? s.terminal,
  };
  return {
    finalChange,
    ruleUpdates,
    parentUpdates,
    blockingErrors,
    spec,
    batch,
    replacement,
    direct,
    directParents,
    needsConfirmation,
  };
}
export type Projection = ReturnType<typeof project>;
