import { targets, nameOf } from "./groups/schema";
import { Dependencies, removeSet } from "./Distribution";
import { useState } from "react";
import { txt as t } from "../locale";
import { Button } from "../ui/button";
import { Badge, Order, shift, useWork } from "./Common";
import { labels, type Spec, type Policy, type Preview } from "./model";

type Modify = (v: Partial<Spec>) => void;
const short = (s: string) =>
  s
    .replace("geosite/classical/", "")
    .replace("geoip/classical/", "IP · ")
    .replace(".list", "")
    .replace("project:", t("项目 · ", "Project · "));

export function PolicyView({ spec, modify }: { spec: Spec; modify?: Modify }) {
  const p = spec.policy;
  if (!p) return null;
  const update = (changes: Partial<Policy>) =>
    modify?.({ policy: { ...p, ...changes }, resolutions: "" });
  const profile = spec.distribution?.profile ?? spec.profile;
  const ads = profile?.ads;
  const early = spec.definitions?.find((d) => d.code === profile?.earlyCode);
  const last = spec.distribution?.terminalSet;
  const movable = p.order.filter((s) => s !== ads && s !== last);
  const branch = (key: string) =>
    p.reject.includes(key) ? "reject" : p.direct.includes(key) ? "direct" : "";
  const role = (key: string, type: string) =>
    update({
      reject: [
        ...p.reject.filter((s) => s !== key),
        ...(type === "reject" ? [key] : []),
      ],
      direct: [
        ...p.direct.filter((s) => s !== key),
        ...(type === "direct" ? [key] : []),
      ],
    });
  return (
    <div className="rt-box rt-stack-sm">
      <div className="rt-bar">
        <strong>
          {t("选择性 QUIC · UDP 443", "Selective QUIC · UDP 443")}
        </strong>
        <Badge>{t("合并配置", "Merged only")}</Badge>
      </div>
      <small>
        {t(
          "本地覆盖、方案增补、隐私、已启用的遥测与模板例外先匹配。以下三步只处理 UDP 443。",
          "Local overrides, additions, privacy, telemetry and template exceptions come first. These three steps apply only to UDP 443.",
        )}
      </small>
      <div>
        <b>1 · {t("拒绝", "Reject")}</b>
        <p>
          {[...p.reject.map(short), ...(profile?.rejectConditions || [])].join(
            " / ",
          )}
        </p>
      </div>
      <div>
        <b>2 · {t("直连", "Direct")}</b>
        <p>
          {[...(profile?.directConditions || []), ...p.direct.map(short)].join(
            " / ",
          )}
        </p>
      </div>
      <b>3 · {t("拒绝其余 UDP 443", "Reject remaining UDP 443")}</b>
      <small>
        {t(
          "切换绑定来源会清除顺序确认和排除项。请核对站点、地址和额外提供方的实际绑定。",
          "Changing a source clears order approvals and exclusions. Check the current bindings for sites, IPs and additional providers.",
        )}
      </small>
      {spec.distribution ? (
        <Dependencies spec={spec} modify={modify} />
      ) : (
        <details>
          <summary>
            {t("优先出口与项目条件", "Early routes and project conditions")}
          </summary>
          <small>
            {t(
              "勾选的项目条件优先于常规集合与最终出口。",
              "Selected project conditions precede regular sets and the final route.",
            )}
          </small>
          {[...new Set([...(early?.extra ?? []), ...p.early])]
            .filter((s) => /^DOMAIN(-SUFFIX)?,/.test(s))
            .map((s) => (
              <label key={s} className="rt-check">
                <input
                  type="checkbox"
                  disabled={!modify}
                  checked={p.early.includes(s)}
                  onChange={(e) =>
                    update({
                      early: e.target.checked
                        ? [...p.early, s]
                        : p.early.filter((x) => x !== s),
                    })
                  }
                />
                <code>{s}</code> → {nameOf(spec, early?.target ?? "")}
              </label>
            ))}
        </details>
      )}
      <details>
        <summary>
          {t(
            "集合顺序、常规出口与 QUIC 角色",
            "Set order, normal targets and QUIC roles",
          )}{" "}
          · {p.order.length}
        </summary>
        <small>
          {t(
            "按此顺序跨来源匹配。QUIC 角色只影响上述分支。广告先于模板例外，随后执行三步。",
            "Match across sources in this order. QUIC roles apply only to the branches above. Ads precede template exceptions and the three steps.",
          )}
        </small>
        {p.order.map((key, i) => {
          const d = spec.definitions?.find((d) => "project:" + d.code === key);
          const item = spec.sources
            .flatMap((s) => s.items)
            .find((s) => s.path === key);
          const target = d?.target || item?.target || "";
          return (
            <div key={key} className="rt-bar rt-ranked">
              <div className="rt-actions">
                {modify && key !== ads && key !== last && (
                  <Order
                    index={movable.indexOf(key)}
                    count={movable.length}
                    move={(delta) =>
                      update({
                        order: [
                          ...p.order.filter((k) => k === ads),
                          ...shift(movable, movable.indexOf(key), delta),
                          ...(last ? [last] : []),
                        ],
                      })
                    }
                  />
                )}
                <code>
                  {i + 1} · {key}
                </code>
              </div>
              {modify && key !== ads && key !== last ? (
                <div className="rt-actions">
                  <select
                    aria-label={t("常规出口", "Normal target") + " " + key}
                    value={target}
                    onChange={(e) =>
                      modify({
                        resolutions: "",
                        ...(d
                          ? {
                              definitions: spec.definitions?.map((x) =>
                                x === d ? { ...d, target: e.target.value } : x,
                              ),
                            }
                          : {
                              sources: spec.sources.map((s) => ({
                                ...s,
                                items: s.items.map((x) =>
                                  x === item
                                    ? { ...x, target: e.target.value }
                                    : x,
                                ),
                              })),
                            }),
                      })
                    }
                  >
                    {targets(spec).map((k) => (
                      <option key={k} value={k}>
                        {nameOf(spec, k)}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={"QUIC " + key}
                    value={branch(key)}
                    onChange={(e) => role(key, e.target.value)}
                  >
                    <option value="">{t("不参与", "No role")}</option>
                    <option value="reject">QUIC · {t("拒绝", "Reject")}</option>
                    <option value="direct">QUIC · {t("直连", "Direct")}</option>
                  </select>
                  {spec.distribution && (
                    <Button
                      variant="ghost"
                      onClick={() => modify(removeSet(spec, key))}
                    >
                      {t("移出组合", "Remove")}
                    </Button>
                  )}
                </div>
              ) : (
                <b>{nameOf(spec, target)}</b>
              )}
            </div>
          );
        })}
      </details>
      {spec.client === "shadowrocket" && (
        <>
          <small>
            {t(
              "未经验证的正则会阻止保存。可逐项核对并排除，原本命中的流量将继续匹配。终结覆盖只能合并下发。",
              "Unverified regex blocks saving. After review you may exclude specific conditions. Matching traffic then falls through. Final coverage requires a merged configuration.",
            )}
          </small>
          {!!p.excluded.length && (
            <div className="rt-bar">
              <Badge tone="warn">
                {t("已排除", "Excluded")} · {p.excluded.length}
              </Badge>
              {modify && (
                <Button
                  variant="outline"
                  onClick={() => update({ excluded: [] })}
                >
                  {t("清除排除项", "Clear exclusions")}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
export function ReviewExclusions({
  value,
  spec,
  modify,
}: {
  value: Preview;
  spec: Spec;
  modify: Modify;
}) {
  const [selected, select] = useState<string[]>([]);
  const p = spec.policy,
    rows = value.adaptations?.pending || [];
  if (!p || !rows.length) return null;
  const chosen = rows.filter((row) => selected.includes(row.id));
  return (
    <div className="rt-alert rt-stack-sm">
      <b>
        {t(
          "排除会改变匹配结果，请逐项确认。",
          "Exclusions change routing. Review each condition.",
        )}
      </b>
      {rows.map((r) => (
        <label className="rt-check" key={r.id}>
          <input
            type="checkbox"
            checked={selected.includes(r.id)}
            onChange={(e) =>
              select(
                e.target.checked
                  ? [...selected, r.id]
                  : selected.filter((k) => k !== r.id),
              )
            }
          />
          <code>
            {r.path} · {r.condition}
          </code>
        </label>
      ))}
      <Button
        disabled={!chosen.length}
        onClick={() =>
          modify({
            policy: {
              ...p,
              excluded: [...p.excluded, ...chosen.map((r) => r.id)],
            },
            resolutions: "",
          })
        }
      >
        {t("排除所选并重新校验", "Exclude selected and revalidate")} ·{" "}
        {chosen.length}
      </Button>
    </div>
  );
}
