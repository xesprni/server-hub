import { useState, useEffect } from "react";
import { Button as B } from "../ui/button";
import { Sheet, Health, Regions, CoverageGrid, useAction } from "./Common";
import {
  type Store,
  type Options,
  type Subscription,
  type Coverage,
  read,
  change,
  toggle,
  message,
  loadPlans,
} from "./data";
import type { Plan } from "../routing/model";
const steps = ["命名与归属", "节点来源", "分流方案", "配额与有效期"];
function dateInput(s: number) {
  if (!s) return "";
  const d = new Date(s * 1000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}
export function Wizard({
  store,
  initial: s,
  close,
  done,
}: {
  store: Store;
  initial?: Subscription;
  close: () => void;
  done: (id: number) => void;
}) {
  const [step, go] = useState(0),
    [name, title] = useState(s?.display_name || ""),
    [remark, note] = useState(s?.remark || ""),
    [owner, setOwner] = useState(s?.owner_kind || "self"),
    [customer, setCustomer] = useState(s?.customer_id || ""),
    [offer, pickOffer] = useState(""),
    [options, setOptions] = useState<Options>(),
    [plans, setPlans] = useState<Plan[]>([]);
  const [groups, pick] = useState(s?.node_group_ids || []),
    [include, add] = useState(s?.explicit_node_ids || []),
    [exclude, omit] = useState(s?.excluded_node_ids || []),
    [routing, route] = useState(s?.delivery_mode === "routing"),
    [plan, setPlan] = useState(s?.routing_plan_id || 0),
    [report, setReport] = useState<Coverage>(),
    [warning, warn] = useState("");
  const [quota, setQuota] = useState(String((s?.quota_bytes || 0) / 1e9)),
    [unit, units] = useState("GB"),
    [reset, period] = useState(s?.reset_period_days ?? 30),
    [expires, date] = useState(dateInput(s?.expires_at || 0)),
    [custom, setCustom] = useState(
      !!s && ![0, 30, 90].includes(s.reset_period_days),
    );
  const { busy, error, run } = useAction();
  useEffect(() => {
    const c = new AbortController();
    Promise.all([
      read<Options>("subscriptions/options", c.signal),
      loadPlans(c.signal),
    ])
      .then(([o, ps]) => {
        setOptions(o);
        setPlans(
          ps.filter(
            (p) =>
              p.enabled &&
              !p.spec.moduleExceptions &&
              (!p.spec.groupSubscription || p.spec.groupSubscription === s?.id),
          ),
        );
      })
      .catch((e) => {
        if (!c.signal.aborted) warn(message(e));
      });
    return () => c.abort();
  }, [s?.id]);
  const payload = {
    node_group_ids: groups,
    explicit_node_ids: include,
    excluded_node_ids: exclude,
    routing_plan_id: routing && plan ? plan : null,
  };
  useEffect(() => {
    const c = new AbortController();
    setReport(undefined);
    const timer = setTimeout(
      () =>
        change<Coverage>(
          "subscriptions/preview-coverage",
          payload,
          "POST",
          c.signal,
        )
          .then((r) => {
            if (!c.signal.aborted) {
              setReport(r);
              warn("");
            }
          })
          .catch((e) => {
            if (!c.signal.aborted) warn(message(e));
          }),
      180,
    );
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [groups, include, exclude, plan, routing]);
  const selected = options?.offers.find((o) => o.id === offer);
  const fill = () => {
    if (!selected) return;
    pick([selected.group]);
    add([]);
    omit([]);
    route(!!selected.plan);
    setPlan(selected.plan || 0);
    setQuota(String(selected.quota));
    units("GB");
    period(selected.days);
    setCustom(![30, 90].includes(selected.days));
  };
  const bytes = Math.round(+quota * (unit === "TB" ? 1e12 : 1e9));
  const ok = [
    name.trim() && (owner === "self" || customer),
    !!report?.total_count,
    !!report && (!routing || !!plan),
    quota !== "" &&
      bytes >= 0 &&
      Number.isSafeInteger(bytes) &&
      (!custom || (reset > 0 && Number.isInteger(reset) && reset <= 36500)),
  ][step];
  const submit = () =>
    run(async () => {
      const data = await change<{ id: number }>(
        "subscriptions" + (s ? "/" + s.id : ""),
        {
          ...payload,
          display_name: name.trim(),
          owner_kind: owner,
          customer_id: owner === "mtcloud" ? customer : null,
          remark,
          delivery_mode: routing ? "routing" : "nodes_only",
          quota_bytes: bytes,
          reset_period_days: reset,
          expires_at:
            s && expires === dateInput(s.expires_at)
              ? s.expires_at
              : expires
                ? Math.floor(new Date(expires + "T23:59:59").getTime() / 1000)
                : 0,
          revision: s?.revision,
        },
        s ? "PATCH" : "POST",
      );
      done(data.id);
    });
  return (
    <Sheet
      wide
      title={s ? "编辑订阅" : "创建订阅"}
      close={close}
      footer={
        <>
          <B variant="ghost" data-dismiss>
            取消
          </B>
          <div className="nx-flow">
            {step > 0 && (
              <B variant="outline" onClick={() => go(step - 1)}>
                上一步
              </B>
            )}
            <B
              disabled={!ok || busy}
              onClick={step < 3 ? () => go(step + 1) : submit}
            >
              {step < 3 ? "下一步" : s ? "保存订阅" : "确认创建"}
            </B>
          </div>
        </>
      }
    >
      <div className="nx-steps">
        {steps.map((x, i) => (
          <span key={i} aria-current={i === step ? "step" : undefined}>
            {i + 1} · {x}
          </span>
        ))}
      </div>
      {step === 0 && (
        <>
          <label>
            订阅名称
            <input
              name="display_name"
              placeholder="例如 研发团队 · 亚太"
              value={name}
              onChange={(e) => title(e.target.value)}
            />
          </label>
          <label>
            备注
            <input value={remark} onChange={(e) => note(e.target.value)} />
          </label>
          <h3>订阅归属</h3>
          <div className="nx-flow">
            <B
              variant="outline"
              aria-pressed={owner === "self"}
              onClick={() => setOwner("self")}
            >
              自用 / 团队
            </B>
            <B
              variant="outline"
              aria-pressed={owner === "mtcloud"}
              onClick={() => setOwner("mtcloud")}
            >
              关联 MtCloud 客户
            </B>
          </div>
          {owner === "mtcloud" && (
            <>
              <label>
                客户
                <select
                  value={customer}
                  onChange={(e) => setCustomer(e.target.value)}
                >
                  <option value="">选择客户</option>
                  {options?.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                推荐套餐
                <select
                  value={offer}
                  onChange={(e) => pickOffer(e.target.value)}
                >
                  <option value="">选择套餐</option>
                  {options?.offers.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} · {o.quota} GB
                    </option>
                  ))}
                </select>
              </label>
              <B
                variant="outline"
                disabled={!selected || !customer}
                onClick={fill}
              >
                一键回填分组、方案与配额
              </B>
            </>
          )}
          <div className="directory nx-bin">
            <small>下一步可选分组</small>
            <div className="checks nx-flow">
              {store.directory.items.map((g) => (
                <span className="nx-tag" key={g.id}>
                  {g.name} · {g.slug}
                </span>
              ))}
            </div>
          </div>
        </>
      )}
      {step === 1 && (
        <>
          <div className="nx-grid">
            {store.directory.items.map((g) => (
              <label key={g.id} className="nx-bin">
                <span className="nx-flow">
                  <input
                    type="checkbox"
                    checked={groups.includes(g.id)}
                    onChange={() => pick(toggle(groups, g.id))}
                  />
                  {g.name}
                  <Health row={g} />
                </span>
                <Regions counts={g.region_counts} />
              </label>
            ))}
          </div>
          <details>
            <summary>追加 / 排除单个节点</summary>
            {store.nodes
              .filter((n) => !n.revoked)
              .map((n) => (
                <label className="nx-check" key={n.id}>
                  <b className="nx-grow">{n.name}</b>
                  <select
                    value={
                      exclude.includes(n.id)
                        ? "omit"
                        : include.includes(n.id)
                          ? "include"
                          : ""
                    }
                    onChange={(e) => {
                      add([
                        ...include.filter((x) => x !== n.id),
                        ...(e.target.value === "include" ? [n.id] : []),
                      ]);
                      omit([
                        ...exclude.filter((x) => x !== n.id),
                        ...(e.target.value === "omit" ? [n.id] : []),
                      ]);
                    }}
                  >
                    <option value="">跟随分组</option>
                    <option value="include">追加</option>
                    <option value="omit">排除</option>
                  </select>
                </label>
              ))}
          </details>
        </>
      )}
      {(step === 1 || step === 2) && (
        <div className="nx-strip nx-flow">
          {report ? (
            <>
              <b>已聚合 {report.total_count} 个唯一节点</b>
              <Health row={report} />
              <Regions counts={report.region_counts} />
            </>
          ) : (
            "正在检查覆盖度…"
          )}
        </div>
      )}
      {step === 2 && (
        <>
          <div className="nx-flow">
            <B
              variant="outline"
              aria-pressed={routing}
              onClick={() => {
                route(true);
                if (!plan) setPlan(plans[0]?.id || 0);
              }}
            >
              含智能分流
            </B>
            <B
              variant="outline"
              aria-pressed={!routing}
              onClick={() => route(false)}
            >
              仅节点模式
            </B>
          </div>
          {routing && (
            <>
              <label>
                绑定分流方案
                <select value={plan} onChange={(e) => setPlan(+e.target.value)}>
                  <option value={0}>选择方案</option>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · v{p.revision}
                    </option>
                  ))}
                </select>
              </label>
              {plan > 0 && report && (
                <>
                  <h3>策略组节点覆盖度检查</h3>
                  <CoverageGrid data={report} />
                  {report.coverage_warning_count > 0 && (
                    <p className="is-warn">
                      {report.coverage_warning_count}{" "}
                      个节点池没有匹配的节点，请检查业务范围和排除项。
                    </p>
                  )}
                  {!!report.suggested_group_ids.length && (
                    <B
                      variant="outline"
                      onClick={() =>
                        pick([
                          ...new Set([
                            ...groups,
                            ...report.suggested_group_ids,
                          ]),
                        ])
                      }
                    >
                      一键补选缺失地区分组 ·{" "}
                      {store.directory.items
                        .filter((g) =>
                          report.suggested_group_ids.includes(g.id),
                        )
                        .map((g) => g.name)
                        .join("、")}
                    </B>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
      {step === 3 && (
        <>
          <h3>流量配额</h3>
          <div className="nx-flow">
            <input
              aria-label="配额"
              type="number"
              min={0}
              value={quota}
              onChange={(e) => setQuota(e.target.value)}
            />
            <select
              value={unit}
              aria-label="单位"
              onChange={(e) => units(e.target.value)}
            >
              <option>GB</option>
              <option>TB</option>
            </select>
          </div>
          <div className="nx-flow">
            {[100, 200, 500, 1000, 0].map((x) => (
              <B
                key={x}
                variant="outline"
                aria-pressed={bytes === x * 1e9}
                onClick={() => {
                  setQuota(String(x === 1000 ? 1 : x));
                  units(x === 1000 ? "TB" : "GB");
                }}
              >
                {!x ? "不限" : x === 1000 ? "1 TB" : x + " GB"}
              </B>
            ))}
          </div>
          <h3>重置周期</h3>
          <div className="nx-flow">
            {[30, 90, 0, -1].map((n, i) => (
              <B
                key={n}
                variant="outline"
                aria-pressed={custom ? n === -1 : n === reset}
                onClick={() => {
                  setCustom(n < 0);
                  period(n < 0 ? 1 : n);
                }}
              >
                {["每 30 天", "每 90 天", "不自动重置", "自定义天数"][i]}
              </B>
            ))}
          </div>
          {custom && (
            <label>
              重置天数
              <input
                type="number"
                min={1}
                value={reset}
                onChange={(e) => period(+e.target.value)}
              />
            </label>
          )}
          <label>
            有效期
            <input
              type="date"
              value={expires}
              onChange={(e) => date(e.target.value)}
            />
          </label>
          <div className="nx-flow">
            {[30, 90, 365, 0].map((n) => (
              <B
                variant="outline"
                key={n}
                onClick={() =>
                  date(n ? dateInput(Date.now() / 1000 + n * 86400) : "")
                }
              >
                {n ? "+ " + n + " 天" : "永久有效"}
              </B>
            ))}
          </div>
        </>
      )}
      {warning && <p role="alert">{warning}</p>}
      {error}
    </Sheet>
  );
}
