import { useEffect, useState } from "react";
import { Button as B } from "../ui/button";
import { CoverageGrid, Sheet, Progress, Tags, useAction } from "./Common";
import { Duration, Owner, PlanLink } from "./Subscriptions";
import { Wizard } from "./Wizard";
import { Delivery } from "./Delivery";
import {
  type Store,
  type Subscription,
  change,
  read,
  mutate,
  stamp,
  message,
} from "./data";
const reasons: Record<string, string> = {
  ready: "已就绪",
  offline: "节点离线",
  disabled: "节点已停用",
  deploying: "等待部署",
  kernel: "内核未运行",
  pending: "等待凭据确认",
  inactive: "订阅未生效",
  revoking: "等待撤回",
};
export function Workbench({
  store,
  reload,
  id,
  refreshAt,
}: {
  store: Store;
  reload: () => void;
  id: number;
  refreshAt: number;
}) {
  const [s, set] = useState<Subscription>(),
    [err, fail] = useState(""),
    [edit, show] = useState(false),
    [action, ask] = useState(""),
    [confirm, type] = useState(""),
    [version, bump] = useState(0),
    [notice, note] = useState("");
  const [cooldown, setCooldown] = useState<Record<number, number>>({});
  useEffect(() => {
    const until = Object.values(cooldown);
    if (!until.length) return;
    const timer = window.setTimeout(
      () =>
        setCooldown((old) =>
          Object.fromEntries(
            Object.entries(old).filter(([, end]) => end > Date.now()),
          ),
        ),
      Math.max(0, Math.min(...until) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [cooldown]);
  const { run, busy, error } = useAction(),
    path = "subscriptions/" + id;
  useEffect(() => {
    const c = new AbortController();
    read<Subscription>(path, c.signal)
      .then((r) => {
        if (!c.signal.aborted) {
          set(r);
          fail("");
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(message(e));
      });
    return () => c.abort();
  }, [path, store, refreshAt, version]);
  const update = () => {
    bump((n) => n + 1);
    reload();
  };
  if (!s || err) return <p role="status">{err || "读取订阅…"}</p>;
  const reset = s.reset_period_days * 86400,
    next = reset
      ? s.since +
        (Math.floor((Date.now() / 1000 - s.since) / reset) + 1) * reset
      : 0;
  const choices: Record<string, string> = {
    重签订阅链接: "已复制的旧链接和二维码将立即失效。",
    重置节点凭据: "所有设备都需要重新拉取配置，节点需要重新同步。",
    清零当期用量: "本周期累计流量将被归零，操作将记入审计。",
    [s.enabled ? "停用订阅" : "启用订阅"]: s.enabled
      ? "所有已下发节点将撤销授权。"
      : "恢复有效期内的节点访问。",
    删除订阅: "撤回全部授权并永久停用关联链接，保留计费与审计记录。",
  };
  const strong = ["删除订阅", "重置节点凭据"].includes(action);
  const perform = () =>
    run(async () => {
      if (action === "重签订阅链接")
        await change(path + "/rotate-link", { confirmed: true });
      else if (action === "重置节点凭据")
        await mutate("/" + path + "/rotate-credential", {}, "POST");
      else if (action === "清零当期用量")
        await mutate("/" + path + "/reset", {}, "POST", crypto.randomUUID());
      else if (action === "删除订阅") {
        await change(path, { confirm, revision: s.revision }, "DELETE");
        location.assign("/subscriptions");
        return;
      } else
        await change(
          path,
          { enabled: !s.enabled, revision: s.revision },
          "PATCH",
        );
      note(action + "已完成");
      ask("");
      update();
    });
  return (
    <article className="nx-stack nx-workbench">
      <div className="nx-row">
        <div>
          <div className="nx-flow">
            <h1>{s.display_name}</h1>
            <span className={"nx-tag " + (s.active ? "is-ok" : "is-warn")}>
              {s.active ? "生效中" : s.enabled ? "不可用" : "已停用"}
            </span>
          </div>
          <Owner s={s} /> <small>{s.remark}</small>
        </div>
        <div className="nx-flow actions">
          <a href="/subscriptions">返回订阅</a>
          {!s.managed && <B onClick={() => show(true)}>编辑订阅</B>}
        </div>
      </div>
      {notice && (
        <p className="nx-note" role="status">
          {notice}
        </p>
      )}
      {s.managed ? (
        <section className="nx-card">
          <h3>MtCloud 托管订阅</h3>
          <p>
            客户链接和凭据由服务中心管理。请通过客户详情查看授权与服务状态。
          </p>
        </section>
      ) : (
        <Delivery key={version} s={s} />
      )}
      <div className="nx-cards">
        <section className="nx-card">
          <h3>流量与账期</h3>
          <Progress s={s} />
          <Duration s={s} />
          <div className="nx-row">
            下次重置<b>{stamp(next)}</b>
          </div>
          <div className="nx-row">
            到期时间<b>{stamp(s.expires_at)}</b>
          </div>
        </section>
        <section className="nx-card">
          <div className="nx-row">
            <h3>分流覆盖</h3>
            {s.routing_plan_id && (
              <a href={"/routing?plan=" + s.routing_plan_id}>编辑分流方案 ↗</a>
            )}
          </div>
          <PlanLink s={s} />
          <Tags groups={s.node_groups} />
          {s.coverage.length > 0 && (
            <details>
              <summary>查看 {s.coverage.length} 个节点池</summary>
              <CoverageGrid data={s} />
            </details>
          )}
        </section>
      </div>
      <h2>节点就绪矩阵 · {s.nodes_readiness.length}</h2>
      <table className="nx-table">
        <thead>
          <tr>
            <th>节点</th>
            <th>来源分组</th>
            <th>地区 / 在线</th>
            <th>凭据同步</th>
            <th>版本</th>
            <th>最近同步</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {s.nodes_readiness.map((n) => (
            <tr key={n.id}>
              <td>
                <strong>{n.name}</strong>
              </td>
              <td>
                <Tags
                  groups={s.node_groups.filter((g) =>
                    n.group_ids.includes(g.id),
                  )}
                />
              </td>
              <td>
                {n.region_code} · {n.online ? "在线" : "离线"}
              </td>
              <td className={n.reason === "ready" ? "is-ok" : "is-warn"}>
                {reasons[n.reason]}
              </td>
              <td>v{n.version}</td>
              <td>{stamp(n.ack_at)}</td>
              <td>
                {!s.managed && (
                  <B
                    variant="outline"
                    disabled={busy || !!cooldown[n.id]}
                    onClick={() =>
                      run(async () => {
                        const result = await change<{
                          cooldown_seconds: number;
                          deduplicated: boolean;
                        }>(path + "/resync", { node_id: n.id });
                        setCooldown((old) => ({
                          ...old,
                          [n.id]: Date.now() + result.cooldown_seconds * 1000,
                        }));
                        note(
                          n.name +
                            (result.deduplicated
                              ? " 已请求同步，请稍后再试"
                              : " 将在下一次连接时重新确认凭据"),
                        );
                        update();
                      })
                    }
                  >
                    {cooldown[n.id] ? "已请求同步" : "重试同步"}
                  </B>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!action && error}
      {!s.managed && (
        <section className="nx-card">
          <h3>安全与凭据</h3>
          <div className="nx-flow">
            {Object.keys(choices).map((k) => (
              <B
                variant="outline"
                className={k === "删除订阅" ? "nx-danger" : ""}
                key={k}
                onClick={() => {
                  type("");
                  ask(k);
                }}
              >
                {k}
              </B>
            ))}
          </div>
        </section>
      )}
      {action && (
        <Sheet
          modal
          title={action}
          close={() => ask("")}
          footer={
            <>
              <B data-dismiss variant="ghost">
                取消
              </B>
              <B
                variant="destructive"
                onClick={perform}
                disabled={busy || (strong && confirm !== s.display_name)}
              >
                确认{action}
              </B>
            </>
          }
        >
          <p>{choices[action]}</p>
          {strong && (
            <label>
              输入 {s.display_name} 确认
              <input value={confirm} onChange={(e) => type(e.target.value)} />
            </label>
          )}
          {error}
        </Sheet>
      )}
      {edit && (
        <Wizard
          initial={s}
          store={store}
          close={() => show(false)}
          done={() => {
            show(false);
            update();
          }}
        />
      )}
    </article>
  );
}
