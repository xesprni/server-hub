import { Button as B } from "../../ui/button";
import { type Probe, type Group, filter } from "../groups/schema";
export function Probes({
  g,
  mi,
  modify,
}: {
  g: Group;
  mi: boolean;
  modify: (g: Partial<Group>) => void;
}) {
  const p = g.probe || {},
    patch = (delta: Probe) => modify({ probe: { ...p, ...delta } });
  const auto = g.type !== "select";
  return (
    <>
      {auto && (
        <>
          <h3>测速与健康检查</h3>
          <div className="nx-flow">
            <label className="nx-grow">
              测速地址
              <input
                list="probe-presets"
                value={p.url ?? "https://cp.cloudflare.com/generate_204"}
                onChange={(e) => patch({ url: e.target.value })}
              />
            </label>
            <datalist id="probe-presets">
              <option value="https://cp.cloudflare.com/generate_204">
                Cloudflare 204
              </option>
              <option value="https://www.gstatic.com/generate_204">
                Google 204
              </option>
            </datalist>
            {mi && g.type === "url-test" && (
              <label>
                容差 (ms)
                <input
                  type="number"
                  value={p.toleranceMs ?? 50}
                  onChange={(e) => patch({ toleranceMs: +e.target.value })}
                />
              </label>
            )}
          </div>
          <div className="nx-flow">
            测速间隔
            {[5, 10, 30].map((m) => (
              <B
                variant="outline"
                key={m}
                aria-pressed={(p.intervalSeconds ?? 600) === m * 60}
                onClick={() => patch({ intervalSeconds: m * 60 })}
              >
                {m} 分钟
              </B>
            ))}
          </div>
        </>
      )}
      <details>
        <summary>展开进阶参数</summary>
        <div className="nx-stack">
          {auto && mi && (
            <label className="nx-check">
              <input
                type="checkbox"
                checked={p.lazy ?? true}
                onChange={(e) => patch({ lazy: e.target.checked })}
              />
              惰性测速 lazy
            </label>
          )}
          {mi && g.type === "load-balance" && (
            <label>
              均衡策略
              <select
                value={p.strategy || "consistent-hashing"}
                onChange={(e) => patch({ strategy: e.target.value })}
              >
                {["consistent-hashing", "round-robin", "sticky-sessions"].map(
                  (x) => (
                    <option key={x}>{x}</option>
                  ),
                )}
              </select>
            </label>
          )}
          {mi && g.includeAll && <p>空组兜底 · empty-fallback: REJECT</p>}
          {g.members.map(
            (m, i) =>
              m.kind === "filter" &&
              m.field === "name" && (
                <div className="nx-grid" key={i}>
                  {(["include", "exclude"] as const).map((k) => (
                    <label key={k}>
                      {k === "include" ? "filter" : "exclude-filter"}
                      <input
                        value={m[k].join(" ")}
                        onChange={(e) =>
                          modify({
                            members: g.members.map((v, j) =>
                              j === i
                                ? {
                                    ...m,
                                    [k]: e.target.value ? [e.target.value] : [],
                                  }
                                : v,
                            ),
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
              ),
          )}
          <B
            variant="outline"
            onClick={() =>
              modify({
                includeAll: false,
                members: [
                  ...g.members,
                  { ...filter(), mode: "regex", include: [".*"] },
                ],
              })
            }
          >
            添加名称正则
          </B>
        </div>
      </details>
    </>
  );
}
