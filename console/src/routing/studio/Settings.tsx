import { Button as B } from "../../ui/button";
import { Sheet } from "../../network/Common";
import { type Directory, toggle } from "../../network/data";
import type { Plan } from "../model";
import type { Patch } from "./model";

export function Settings({
  plan,
  set,
  patch,
  options,
  directory,
  close,
}: {
  plan: Plan;
  set: (p: Plan) => void;
  patch: Patch;
  options: { id: number; name: string }[];
  directory?: Directory;
  close: () => void;
}) {
  const spec = plan.spec;
  return (
    <Sheet
      title="方案设置"
      close={close}
      footer={
        <>
          <a
            title="高级编排直接保存生效。停用策略组前，请先在工作区检查引用。"
            href={"/routing?tab=plans&plan=" + plan.id}
          >
            高级编排与材料审阅 ↗
          </a>
          <B data-dismiss>完成</B>
        </>
      }
    >
      <label>
        方案名
        <input
          value={plan.name}
          onChange={(e) => set({ ...plan, name: e.target.value })}
        />
      </label>
      <p>
        客户端 · {spec.client}　权限范围 · {plan.group}
      </p>
      <label className="nx-check">
        <input
          type="checkbox"
          checked={plan.enabled}
          onChange={(e) => set({ ...plan, enabled: e.target.checked })}
        />
        启用方案
      </label>
      <label className="nx-check">
        <input
          type="checkbox"
          checked={spec.sniff}
          onChange={(e) => patch({ sniff: e.target.checked })}
        />
        DNS 嗅探
      </label>
      {spec.distribution ? (
        <p className="nx-bin">
          UDP 443 按原始规则分支依次拒绝、直连和兜底。广告拦截可在策略组调整
          PASS / REJECT 顺序。
        </p>
      ) : (
        <>
          <label className="nx-check">
            <input
              type="checkbox"
              checked={spec.rejectQuic}
              onChange={(e) => patch({ rejectQuic: e.target.checked })}
            />
            拒绝 UDP 443
          </label>
          {spec.client === "mihomo" && (
            <label className="nx-check">
              <input
                type="checkbox"
                checked={spec.adBlock}
                onChange={(e) => patch({ adBlock: e.target.checked })}
              />
              广告拦截
            </label>
          )}
        </>
      )}
      {spec.client === "mihomo" &&
        spec.proxyGroups?.some((g) => g.id === "AdChoice") && (
          <label>
            广告拦截
            <select
              value={
                spec.proxyGroups.find((g) => g.id === "AdChoice")?.members[0]
                  ?.kind === "builtin"
                  ? (
                      spec.proxyGroups.find((g) => g.id === "AdChoice")
                        ?.members[0] as { value: string }
                    ).value
                  : ""
              }
              onChange={(e) =>
                patch({
                  proxyGroups: spec.proxyGroups?.map((g) =>
                    g.id === "AdChoice"
                      ? {
                          ...g,
                          type: "select",
                          probe: {},
                          members:
                            e.target.value === "PASS"
                              ? [
                                  { kind: "builtin", value: "PASS" },
                                  { kind: "builtin", value: "REJECT" },
                                ]
                              : [
                                  { kind: "builtin", value: "REJECT" },
                                  { kind: "builtin", value: "PASS" },
                                ],
                        }
                      : g,
                  ),
                })
              }
            >
              <option value="PASS">PASS · 继续匹配</option>
              <option value="REJECT">REJECT · 拒绝</option>
            </select>
          </label>
        )}
      <h3>限定节点分组</h3>
      <small>留空时使用授权订阅内的全部节点。选择多个分组时取并集。</small>
      <div className="nx-flow">
        {directory?.items.map((g) => (
          <B
            key={g.id}
            variant="outline"
            aria-pressed={!!spec.node_group_ids?.includes(g.id)}
            onClick={() =>
              patch({
                node_group_ids: toggle(spec.node_group_ids || [], g.id),
              })
            }
          >
            {g.name}
          </B>
        ))}
      </div>
      <label>
        绑定授权订阅
        <select
          value={spec.groupSubscription || 0}
          onChange={(e) =>
            patch({ groupSubscription: +e.target.value || null })
          }
        >
          <option value={0}>由订阅选择 · 动态成员</option>
          {options.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <a href="/routing?tab=links">管理独立下发链接 ↗</a>
    </Sheet>
  );
}
