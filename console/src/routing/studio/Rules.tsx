import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Search, Trash2 } from "lucide-react";
import { Button as B } from "../../ui/button";
import { Sheet } from "../../network/Common";
import { change, message } from "../../network/data";
import { references } from "./impact/references";
import { Catalog } from "../Catalog";
import { appendSet, terminalRoute, removeSet, canPick } from "../Distribution";
import { newKey, type Custom } from "../model";
import { targets, nameOf, initialTarget } from "../groups/schema";
import { type Zone, type Conflict, move, path } from "./model";
type Result = {
  index: number;
  rule: string;
  condition: string;
  id?: string;
  layer: string;
  chain: string[];
};
const labels = ["全部", "本地覆盖", "方案增补", "上游规则集", "兜底", "冲突"];
export function Rules({
  plan,
  diff,
  patch,
  store,
  target,
  alerts,
}: Zone & { target: string; alerts: boolean }) {
  const s = plan.spec,
    p = s.policy,
    d = s.distribution;
  const sources = store.sources.items.filter(
    (x) =>
      x.enabled &&
      canPick(x) &&
      (!x.group || x.group === "*" || x.group === plan.group),
  );
  const [q, type] = useState(""),
    [hit, result] = useState<Result>(),
    [error, fail] = useState(""),
    [layer, select] = useState(alerts ? 5 : 0),
    [to, set] = useState(target),
    [dialog, open] = useState(""),
    [source, pick] = useState(sources[0]?.id);
  const [custom, edit] = useState<Custom>({
      id: "r-" + newKey(),
      type: "DOMAIN-SUFFIX",
      value: "",
      target: initialTarget(s) || "DIRECT",
      enabled: true,
    }),
    [local, override] = useState(true);
  useEffect(() => {
    const c = new AbortController();
    result(undefined);
    fail("");
    if (!q.trim() || !diff || diff.health.state === "pending") return;
    const delay = setTimeout(
      () =>
        change<Result>(
          path(plan.id) + "simulate-match",
          { ...plan, target: q.trim() },
          "POST",
          c.signal,
        )
          .then((x) => {
            if (!c.signal.aborted) result(x);
          })
          .catch((e) => {
            if (!c.signal.aborted)
              fail(
                e?.status === 429 ? "模拟请求已限流，请稍后重试。" : message(e),
              );
          }),
      350,
    );
    return () => {
      clearTimeout(delay);
      c.abort();
    };
  }, [q, plan, diff]);
  const bindings = s.sources.flatMap((x) =>
    x.items.map((i) => ({ ...i, source: x.id })),
  );
  const order = p?.order || bindings.map((i) => i.path);
  const supplemental =
    to && layer === 0
      ? references(s).filter((r) => r.supplemental && r.target === to)
      : [];
  const rows = [
    ...s.rules.map((x, i) => ({ ...x, layer: 1, i, detail: x.type, from: 0 })),
    ...s.additions.map((x, i) => ({
      ...x,
      layer: 2,
      i,
      detail: x.type,
      from: 0,
    })),
    ...order.map((path, i) => {
      const b = bindings.find((x) => x.path === path)!;
      return {
        id: path,
        layer: 3,
        i,
        detail:
          store.sources.items.find((x) => x.id === b?.source)?.name || path,
        value: d?.aliases[path] || path,
        enabled: b?.enabled ?? true,
        target: b?.target || s.terminal,
        from: b?.source,
      };
    }),
    {
      layer: 4,
      id: "terminal",
      i: 0,
      value: "MATCH / FINAL",
      detail: "其余全部流量",
      target: s.terminal,
      enabled: true,
      from: 0,
    },
  ];
  const conflicts = diff?.conflicts || [],
    issue = (id: string) => conflicts.find((c) => c.id === id);
  const match = (n: number, r: (typeof rows)[number]) =>
    n === 0 || n === r.layer || (n === 5 && !!issue(r.id));
  const sync = (id: string, delta: Partial<Custom>) => {
    if (id === "terminal") patch(terminalRoute(s, delta.target!));
    else
      patch({
        rules: s.rules.map((x) => (x.id === id ? { ...x, ...delta } : x)),
        additions: s.additions.map((x) =>
          x.id === id ? { ...x, ...delta } : x,
        ),
        sources: s.sources.map((x) => ({
          ...x,
          items: x.items.map((y) => (y.path === id ? { ...y, ...delta } : y)),
        })),
      });
  };
  const shift = (layer: number, i: number, j: number) => {
    if (layer === 1) patch({ rules: move(s.rules, i, j) });
    if (layer === 2) patch({ additions: move(s.additions, i, j) });
    if (layer === 3 && p) patch({ policy: { ...p, order: move(order, i, j) } });
  };
  const fix = (r: (typeof rows)[number], c: Conflict) => {
    if (c.kind === "duplicate") {
      sync(r.id, { enabled: false });
      return;
    }
    const first = rows.find((x) => x.id === c.earlier);
    if (!first) return;
    if (first.layer === r.layer) shift(r.layer, r.i, first.i);
    else if (r.layer === 2 && first.layer === 1) {
      const rules = s.rules.slice();
      rules.splice(first.i, 0, s.additions[r.i]);
      patch({ rules, additions: s.additions.filter((x) => x.id !== r.id) });
    }
  };
  const dest = (value: string, update: (x: string) => void) => (
    <select
      aria-label="目标策略组"
      value={value}
      onChange={(e) => update(e.target.value)}
    >
      {targets(s).map((k) => (
        <option value={k} key={k}>
          {nameOf(s, k)}
        </option>
      ))}
    </select>
  );
  const active = sources.find((x) => x.id === source);
  return (
    <>
      <div className="nx-bin nx-stack">
        <label className="nx-flow st-search">
          <Search />
          域名 / IP 命中模拟
          <input
            aria-label="域名或 IP"
            type="search"
            value={q}
            onChange={(e) => type(e.target.value)}
            placeholder="输入域名或 IP，匹配首条规则"
          />
        </label>
        {q && diff?.health.state === "limited" && (
          <small className="is-warn">
            方案处于受限模式，仅按可下发的规则模拟。请求限流时请稍后重试。
          </small>
        )}
        {q && (
          <div className="nx-flow" role="status">
            {hit ? (
              <>
                <strong>
                  #{hit.index} · {hit.rule}
                </strong>
                {hit.chain.map((x, i) => (
                  <span key={i} className="nx-tag">
                    → {x}
                  </span>
                ))}
                <small>{hit.condition}</small>
              </>
            ) : (
              error ||
              (!diff || ["ready", "limited"].includes(diff.health.state)
                ? "正在判定…"
                : "请先检查方案与上游同步状态")
            )}
          </div>
        )}
      </div>
      <div className="nx-row">
        <div className="nx-flow">
          {labels.map((x, i) => (
            <B
              key={x}
              variant="ghost"
              aria-pressed={layer === i}
              onClick={() => select(i)}
            >
              {x} {rows.filter((r) => match(i, r)).length}
            </B>
          ))}
        </div>
        <div className="nx-flow">
          <select
            value={to}
            aria-label="筛选目标策略组"
            onChange={(e) => set(e.target.value)}
          >
            <option value="">全部策略组</option>
            {targets(s).map((t) => (
              <option value={t} key={t}>
                {nameOf(s, t)}
              </option>
            ))}
          </select>
          <B variant="outline" onClick={() => open("从规则源添加")}>
            从规则源添加
          </B>
          <B onClick={() => open("添加自定义规则")}>
            <Plus />
            添加自定义规则
          </B>
        </div>
      </div>
      {supplemental.length > 0 && (
        <section className="nx-bin nx-stack">
          <h3>关联规则与例外 · {supplemental.length}</h3>
          {supplemental.map((r) => (
            <div key={r.key} className="nx-flow">
              <span>{r.label}</span>
              {!r.enabled && <small>已停用规则 · 历史目标</small>}
              <small>→ {nameOf(s, to)}</small>
            </div>
          ))}
        </section>
      )}
      <div className="st-rules">
        {rows.map((r, i) => {
          if (!match(layer, r) || (to && r.target !== to)) return null;
          const c = issue(r.id),
            locked = !!d && (d.profile.ads === r.id || d.terminalSet === r.id);
          const count = [
            0,
            s.rules.length,
            s.additions.length,
            order.length,
            1,
          ][r.layer];
          const fixed =
            locked ||
            (r.layer === 3 &&
              (!p || p.direct.includes(r.id) || p.reject.includes(r.id)));
          return (
            <div
              className={
                "st-rule" +
                (c ? " warning" : "") +
                (hit &&
                (hit.id === r.id || (hit.layer === "terminal" && r.layer === 4))
                  ? " hit"
                  : "")
              }
              key={r.id + "-" + i}
            >
              <div className="st-ruleline">
                <small>#{i + 1}</small>
                <span className="nx-tag">{labels[r.layer]}</span>
                <div className="nx-stack">
                  <strong>{r.value}</strong>
                  <small>{r.detail}</small>
                </div>
                {dest(r.target, (t) =>
                  r.id === d?.terminalSet
                    ? patch(terminalRoute(s, t))
                    : sync(r.id, { target: t }),
                )}
                <small>
                  {diff?.sets?.find((x) => x.path === r.id)?.count ?? 1} 条
                </small>
                <div className="nx-flow">
                  <B
                    variant="ghost"
                    aria-label="上移规则"
                    disabled={
                      locked ||
                      !r.i ||
                      (r.layer === 3 && order[r.i - 1] === d?.profile.ads)
                    }
                    onClick={() => shift(r.layer, r.i, r.i - 1)}
                  >
                    <ArrowUp />
                  </B>
                  <B
                    variant="ghost"
                    aria-label="下移规则"
                    disabled={
                      locked ||
                      r.i === count - 1 ||
                      (r.layer === 3 && order[r.i + 1] === d?.terminalSet)
                    }
                    onClick={() => shift(r.layer, r.i, r.i + 1)}
                  >
                    <ArrowDown />
                  </B>
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={"启用 " + r.value}
                    disabled={fixed || r.layer === 4}
                    checked={r.enabled}
                    onChange={() => sync(r.id, { enabled: !r.enabled })}
                  />
                  {r.layer !== 4 && (
                    <B
                      variant="ghost"
                      disabled={locked}
                      aria-label="删除规则"
                      onClick={() =>
                        patch(
                          r.layer === 3
                            ? removeSet(s, r.id)
                            : {
                                rules: s.rules.filter((x) => x.id !== r.id),
                                additions: s.additions.filter(
                                  (x) => x.id !== r.id,
                                ),
                              },
                        )
                      }
                    >
                      <Trash2 />
                    </B>
                  )}
                </div>
              </div>
              {c && (
                <div className="nx-flow is-warn">
                  {c.kind === "duplicate" ? "重复声明" : "被高优先级规则遮蔽"}
                  <B variant="outline" onClick={() => fix(r, c)}>
                    {c.kind === "duplicate"
                      ? "保留高优先项并禁用重复"
                      : "一键将精细规则上移"}
                  </B>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {dialog === "添加自定义规则" && (
        <Sheet
          title={dialog}
          close={() => open("")}
          modal
          footer={
            <>
              <B variant="ghost" data-dismiss>
                取消
              </B>
              <B
                disabled={!custom.value.trim()}
                onClick={() => {
                  const item = { ...custom, value: custom.value.trim() };
                  patch(
                    local
                      ? { rules: [...s.rules, item] }
                      : { additions: [...s.additions, item] },
                  );
                  edit({ ...custom, id: "r-" + newKey(), value: "" });
                  select(0);
                  set("");
                  open("");
                }}
              >
                添加规则
              </B>
            </>
          }
        >
          <label>
            层级
            <select
              value={Number(local)}
              onChange={(e) => override(e.target.value === "1")}
            >
              <option value={1}>本地覆盖</option>
              <option value={0}>方案增补</option>
            </select>
          </label>
          <label>
            匹配类型
            <select
              value={custom.type}
              onChange={(e) => edit({ ...custom, type: e.target.value })}
            >
              {[
                "DOMAIN-SUFFIX",
                "DOMAIN",
                "DOMAIN-KEYWORD",
                "IP-CIDR",
                "IP-CIDR6",
              ].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            匹配条件
            <input
              value={custom.value}
              onChange={(e) => edit({ ...custom, value: e.target.value })}
            />
          </label>
          <label>
            目标策略组
            {dest(custom.target, (t) => edit({ ...custom, target: t }))}
          </label>
        </Sheet>
      )}
      {dialog === "从规则源添加" && (
        <Sheet title={dialog} wide close={() => open("")}>
          <select value={source} onChange={(e) => pick(+e.target.value)}>
            {sources.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          {active && (
            <div className="rt">
              <Catalog
                key={source}
                s={active}
                choose={(item) => {
                  try {
                    patch(appendSet(s, active, item));
                    open("");
                    select(0);
                  } catch (e) {
                    fail(message(e));
                  }
                }}
              />
            </div>
          )}
          {error && <p className="is-warn">{error}</p>}
        </Sheet>
      )}
    </>
  );
}
