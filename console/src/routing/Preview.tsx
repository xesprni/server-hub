import { newKey } from "./model";
import { useEffect, useRef, useState } from "react";
import { txt as t } from "../locale";
import { Button } from "../ui/button";
import { Badge, Review } from "./Common";
import {
  errorText,
  n,
  labels,
  type Plan,
  type Preview,
  type Spec,
} from "./model";
import { ReviewExclusions } from "./Policy";
import { Status } from "./Status";
import { targets, nameOf, initialTarget, chooseTarget } from "./groups/schema";
import { routing } from "./transport";

// Keep the visible result coupled to both the draft and the complete version vector.
export function usePreview(
  plan: Plan,
  vector: string,
  q: string,
  readOnly = false,
) {
  const [value, set] = useState<Preview>(),
    [waiting, wait] = useState(false),
    [failure, fail] = useState("");
  const [revision, touch] = useState(0);
  const scroll = useRef(false),
    ref = useRef<HTMLDivElement>(null);
  const [checked, remember] = useState("");
  const fingerprint = JSON.stringify([plan, vector, q]);
  useEffect(() => {
    if (!revision && !plan.spec.proxyGroups && !plan.spec.moduleExceptions)
      return;
    const { rules, additions, definitions, sources } = plan.spec;
    if (
      [...rules, ...additions, ...(definitions || [])].some((r) => !r.target) ||
      sources.some((s) => s.items.some((i) => !i.target))
    ) {
      set(undefined);
      wait(false);
      fail(chooseTarget());
      return;
    }
    const ctrl = new AbortController();
    set(undefined);
    wait(true);
    fail("");
    const timer = setTimeout(
      async () => {
        try {
          const response = await routing.preview(
            readOnly
              ? { plan: plan.id, kind: "plan", q }
              : { ...plan, kind: "plan", q },
            ctrl.signal,
          );
          if (!ctrl.signal.aborted) {
            if (
              readOnly &&
              response.revision !== undefined &&
              response.revision !== plan.revision
            ) {
              fail(
                t(
                  "方案修订已变化，请刷新后重试。",
                  "Plan revision changed. Refresh and try again.",
                ),
              );
              return;
            }
            remember(fingerprint);
            set(response);
          }
        } catch (e) {
          if (!ctrl.signal.aborted) fail(errorText(e));
        } finally {
          if (!ctrl.signal.aborted) wait(false);
        }
      },
      scroll.current ? 0 : 240,
    );
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [fingerprint, revision]);
  useEffect(() => {
    if (!revision || !scroll.current || !ref.current) return;
    const el = ref.current;
    if (
      (!value && !failure) ||
      waiting ||
      (checked !== fingerprint && !failure)
    )
      return;
    const y = window.scrollY + el.getBoundingClientRect().top - 84;
    window.scrollTo({ top: Math.max(0, y), behavior: "instant" });
    el.focus({ preventScroll: true });
    scroll.current = false;
  }, [revision, waiting, checked, fingerprint, value, failure]);
  return {
    preview: checked === fingerprint && !waiting ? value : undefined,
    failure,
    waiting,
    ref,
    active: revision > 0,
    recheck: () => {
      scroll.current = false;
      set(undefined);
      wait(true);
      touch((x) => x + 1);
    },
    inspect: () => {
      scroll.current = true;
      set(undefined);
      wait(true);
      touch((x) => x + 1);
    },
    collapse: () => {
      touch(0);
      set(undefined);
      wait(false);
      fail("");
    },
  };
}
export function Results({
  state,
  spec,
  modify,
}: {
  state: ReturnType<typeof usePreview>;
  spec: Spec;
  modify?: (fields: Partial<Spec>) => void;
}) {
  const { preview, ref, active, collapse, failure, waiting } = state;
  if (!active) return null;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="rt-card rt-pad rt-stack rt-result"
      aria-busy={waiting}
    >
      <div className="rt-bar">
        <h2>{t("生效顺序与冲突", "Effective order and conflicts")}</h2>
        <Button variant="ghost" onClick={collapse}>
          {t("收起", "Hide")}
        </Button>
      </div>
      <div role="status" aria-live="polite">
        {waiting
          ? t("正在核对当前版本与顺序…", "Checking versions and order…")
          : failure ||
            (preview?.valid || preview?.canSave
              ? null
              : t("组合尚未通过校验。", "This combination needs review."))}
      </div>
      {preview && (
        <>
          {preview.health && <Status health={preview.health} detail />}
          {preview.reviewProof && modify && (
            <Button
              variant="outline"
              onClick={() => modify({ accepted: preview.reviewProof })}
            >
              {t(
                "我已核对匹配变化，确认本次调整",
                "I reviewed the routing changes. Confirm this revision",
              )}
            </Button>
          )}
          {!!preview.adaptations?.obsolete && modify && (
            <Button
              variant="outline"
              onClick={() =>
                modify({
                  conversions: {},
                  policy: spec.policy
                    ? { ...spec.policy, excluded: [] }
                    : undefined,
                  accepted: "",
                })
              }
            >
              {t(
                "清除过期选择并重新审核",
                "Clear stale choices and review again",
              )}
            </Button>
          )}
          {preview.obsolete?.map((key) => (
            <div className="rt-bar rt-alert" key={key}>
              <span>
                {t(
                  "原裁决引用的来源或目标已失效。",
                  "The selected source or destination changed.",
                )}{" "}
                <code>{key}</code>
              </span>
              {modify && (
                <Button
                  variant="outline"
                  onClick={() => {
                    const decisions = { ...spec.decisions };
                    delete decisions[key];
                    modify({ decisions, resolutions: "" });
                  }}
                >
                  {t("移除失效裁决", "Clear stale decision")}
                </Button>
              )}
            </div>
          ))}
          {modify && spec.policy && (
            <ReviewExclusions spec={spec} modify={modify} value={preview} />
          )}
          <ConflictList spec={spec} report={preview}>
            {preview.conflicts?.map((c) => (
              <div key={c.condition} className="rt-stack-sm rt-box rt-conflict">
                <div className="rt-bar">
                  <code>{c.condition}</code>
                  <Badge tone={c.resolved ? "good" : "warn"}>
                    {c.resolved
                      ? t("已裁决", "Resolved")
                      : t("待选择", "Decision needed")}
                  </Badge>
                </div>
                {c.origins.map((i) => {
                  const part = preview.parts[i],
                    rank = spec.policy
                      ? spec.policy.order.indexOf(part.path) + 1
                      : spec.sources.findIndex((s) => s.id === part.source) + 1;
                  return (
                    <div key={part.choice} className="rt-bar rt-candidate">
                      <div className="rt-actions">
                        <b>
                          {rank > 0 ? "#" + rank + " " : ""}
                          {part.name}
                          {part.source === -5 ? t(" · 内联", " · Inline") : ""}
                        </b>
                        <code>{part.path}</code>
                        <strong>→ {nameOf(spec, part.target)}</strong>
                        {i === c.origins[0] && (
                          <Badge tone="good">
                            {t("建议 · 当前优先", "Suggested · first")}
                          </Badge>
                        )}
                        {c.resolved && i === c.winner && (
                          <Badge>{t("已选择", "Selected")}</Badge>
                        )}
                      </div>
                      {modify && !spec.policy && (
                        <Button
                          variant="outline"
                          disabled={c.resolved && i === c.winner}
                          onClick={() =>
                            modify({
                              decisions: {
                                ...spec.decisions,
                                [c.condition]: part.choice,
                              },
                              resolutions: "",
                            })
                          }
                        >
                          {t("采用此来源", "Use this source")}
                        </Button>
                      )}
                    </div>
                  );
                })}
                {modify && (
                  <LocalChoice
                    condition={c.condition}
                    spec={spec}
                    modify={modify}
                  />
                )}
              </div>
            ))}
          </ConflictList>
          {modify &&
            !!preview.unresolved &&
            preview.proof &&
            !preview.obsolete?.length && (
              <Button onClick={() => modify({ resolutions: preview.proof })}>
                {t(
                  "确认其余冲突均按当前顺序处理",
                  "Resolve remaining conflicts in current order",
                )}
              </Button>
            )}
          <Review value={preview} compact />
          {modify &&
            !spec.policy &&
            preview.adaptations?.pending.map((e, i) => (
              <div key={i} className="rt-actions">
                <code>
                  {e.path} · {e.condition}
                </code>
                <Button
                  variant="outline"
                  onClick={() => {
                    const replacement = window.prompt(
                      t(
                        "明确指定经核准的替代条件，例如 DOMAIN,example.org",
                        "Enter an approved replacement, e.g. DOMAIN,example.org",
                      ),
                    );
                    if (replacement && e.condition)
                      modify({
                        conversions: {
                          ...spec.conversions,
                          [e.id]: replacement,
                        },
                      });
                  }}
                >
                  {t("指定转换", "Set conversion")}
                </Button>
              </div>
            ))}
        </>
      )}
    </div>
  );
}
function ConflictList({
  spec,
  report,
  children,
}: {
  spec: Spec;
  report: Preview;
  children: React.ReactNode;
}) {
  if (!spec.policy) return <>{children}</>;
  if (!report.conflicts?.length) return null;
  return (
    <details className="rt-stack-sm">
      <summary>
        {t(
          "核对跨源冲突与本地覆盖",
          "Review cross-source conflicts and overrides",
        )}{" "}
        ·{" "}
        {report.unresolved
          ? t("未决 ", "Unresolved ") + n(report.unresolved)
          : t("已裁决", "Resolved")}
      </summary>
      <small>
        {t(
          "下列示例按组合中的集合顺序编号。确认顺序适用于全部未决冲突。",
          "Examples use set positions in the template. Confirming applies this order to all unresolved conflicts.",
        )}
      </small>
      {children}
    </details>
  );
}
function LocalChoice({
  condition,
  spec,
  modify,
}: {
  condition: string;
  spec: Spec;
  modify: (fields: Partial<Spec>) => void;
}) {
  const [picked, pick] = useState<string>();
  const options = targets(spec);
  const dest =
    picked === undefined
      ? initialTarget(spec)
      : options.includes(picked)
        ? picked
        : "";
  const split = condition.indexOf(","),
    type = condition.slice(0, split),
    value = condition.slice(split + 1);
  if (
    ![
      "DOMAIN",
      "DOMAIN-KEYWORD",
      "DOMAIN-SUFFIX",
      "IP-CIDR",
      "IP-CIDR6",
      "IP-ASN",
    ].includes(type)
  )
    return null;
  return (
    <div className="rt-actions">
      <select
        aria-label={t("本地出口", "Local policy")}
        value={dest}
        onChange={(e) => pick(e.target.value)}
      >
        {!dest && (
          <option disabled value="">
            {chooseTarget()}
          </option>
        )}
        {options.map((k) => (
          <option key={k} value={k}>
            {nameOf(spec, k)}
          </option>
        ))}
      </select>
      <Button
        variant="outline"
        disabled={!dest}
        onClick={() => {
          const decisions = { ...spec.decisions };
          delete decisions[condition];
          modify({
            rules: [
              {
                id: newKey(),
                type,
                value,
                target: dest,
                enabled: true,
              },
              ...spec.rules,
            ],
            decisions,
            resolutions: "",
          });
        }}
      >
        {t("应用本地覆盖", "Use local override")}
      </Button>
    </div>
  );
}
