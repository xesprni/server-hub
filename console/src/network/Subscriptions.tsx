import { useState } from "react";
import { Plus, Copy, ArrowUpRight } from "lucide-react";
import { Button as B } from "../ui/button";
import { Health, Progress, Tags, SearchBox } from "./Common";
import { days, pct, type Subscription, type Store } from "./data";
import { Wizard } from "./Wizard";
export function Owner({ s }: { s: Subscription }) {
  return s.customer_summary ? (
    <a href={"/commerce/customers?customer=" + s.customer_id}>
      MtCloud · {s.customer_summary.name} ↗
    </a>
  ) : (
    <small>{s.owner_kind === "mtcloud" ? "MtCloud 客户" : "自用 / 团队"}</small>
  );
}
export function PlanLink({ s }: { s: Subscription }) {
  const p = s.routing_plan_summary;
  return p ? (
    <div className="nx-stack">
      <a href={"/routing?plan=" + p.id}>
        {p.name} · v{p.revision}
      </a>
      <small
        className={s.coverage_warning_count || !p.enabled ? "is-warn" : "is-ok"}
      >
        {!p.enabled
          ? "方案已停用"
          : s.coverage_warning_count
            ? s.coverage_warning_count + " 个节点池无覆盖"
            : "含智能分流"}
      </small>
    </div>
  ) : (
    <span className="nx-tag">仅节点</span>
  );
}
export function Duration({ s }: { s: Subscription }) {
  return (
    <small>
      {!s.expires_at
        ? "永久有效"
        : days(s) <= 0
          ? "已到期"
          : "剩余 " + days(s) + " 天"}{" "}
      ·{" "}
      {s.reset_period_days
        ? "每 " + s.reset_period_days + " 天重置"
        : "不自动重置"}
    </small>
  );
}
export function Subscriptions({
  store,
  reload,
}: {
  store: Store;
  reload: () => void;
}) {
  const [q, search] = useState(""),
    [state, choose] = useState(0),
    [open, create] = useState(false),
    [own, set] = useState(""),
    [copied, copy] = useState(0);
  const filters = ["全部", "生效中", "流量预警", "即将到期", "已停用"];
  const rows = store.subs.filter(
    (s) =>
      (!own || own === s.owner_kind) &&
      [
        s.display_name,
        s.customer_summary?.name,
        ...s.node_groups.map((g) => g.name),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q.toLowerCase()) &&
      [true, s.active, pct(s) >= 80, days(s) > 0 && days(s) <= 7, !s.enabled][
        state
      ],
  );
  return (
    <>
      <div className="nx-row">
        <h1>节点订阅</h1>
        <B onClick={() => create(true)}>
          <Plus />
          创建订阅
        </B>
      </div>
      <div className="nx-row">
        <div className="nx-flow">
          {filters.map((f, i) => (
            <B
              key={i}
              variant="ghost"
              aria-pressed={state === i}
              onClick={() => choose(i)}
            >
              {f}
            </B>
          ))}
        </div>
        <div className="nx-flow">
          <SearchBox value={q} set={search} hint="搜索订阅、客户或分组" />
          <select
            aria-label="订阅归属"
            value={own}
            onChange={(e) => set(e.target.value)}
          >
            <option value="">全部归属</option>
            <option value="self">自用 / 团队</option>
            <option value="mtcloud">MtCloud 客户</option>
          </select>
        </div>
      </div>
      <table className="nx-table record-table">
        <thead>
          <tr>
            <th>订阅 / 归属</th>
            <th>节点来源</th>
            <th>分流方案</th>
            <th>用量 / 配额</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id}>
              <td>
                <div className="nx-stack">
                  <a className="nx-strong" href={"/subscriptions/" + s.id}>
                    {s.display_name}
                  </a>
                  <Owner s={s} />
                  <button
                    className="nx-id"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(
                          s.name.startsWith("svc-") ? s.name : String(s.id),
                        );
                        copy(s.id);
                      } catch {
                        copy(-s.id);
                      }
                    }}
                  >
                    {copied === s.id
                      ? "已复制"
                      : copied === -s.id
                        ? "复制失败"
                        : s.name.startsWith("svc-")
                          ? s.name.slice(0, 10) + "…"
                          : "#" + s.id}
                    <Copy />
                  </button>
                </div>
              </td>
              <td>
                <div className="nx-stack">
                  <Tags groups={s.node_groups} />
                  <Health row={s} />
                </div>
              </td>
              <td>
                <PlanLink s={s} />
              </td>
              <td>
                <Progress s={s} />
                <Duration s={s} />
              </td>
              <td>
                <span className={s.active ? "is-ok" : "is-warn"}>
                  {s.active ? "生效中" : s.enabled ? "不可用" : "已停用"}
                </span>
              </td>
              <td>
                <B asChild variant="outline">
                  <a href={"/subscriptions/" + s.id}>
                    工作台
                    <ArrowUpRight />
                  </a>
                </B>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>没有匹配的订阅</p>}
      {open && (
        <Wizard
          store={store}
          close={() => create(false)}
          done={() => {
            create(false);
            reload();
          }}
        />
      )}
    </>
  );
}
