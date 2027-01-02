import { useEffect, useMemo, useRef, useState } from "react";
import { Info, X } from "lucide-react";
import { Dialog } from "../../../ui/controls";
import { Button as B } from "../../../ui/button";
import { change, message } from "../../../network/data";
import type { Plan } from "../../model";
import { type Layout, problem } from "../../groups/schema";
import { path, type Diff } from "../model";
import { inspect, references, toggleSpec, type Impact } from "./references";
import { project, type Projection, type Selection } from "./plan";
import { FinalSection, RulesSection, ParentSection } from "./Sections";
import { memberName } from "./Fields";
import type { useDraft } from "./Draft";
import "./drawer.css";

// Bind every asynchronous answer to the exact projection that requested it.
// A stale success cannot enable Apply, even before the effect cleanup runs.
function useCheck(
  plan: Plan,
  result: Projection,
  current: boolean,
  writes: ReturnType<typeof useDraft>,
  confirmed: boolean,
) {
  const { revision, updatedAt } = writes;
  const [checked, set] = useState<{
    result: Projection;
    error: string;
    stamp?: string;
  }>();
  const blocked = !current || result.blockingErrors.length > 0;
  useEffect(() => {
    if (blocked) return;
    const controller = new AbortController(),
      signal = controller.signal;
    const timer = setTimeout(async () => {
      try {
        const { resolution, policyError, policyStamp } = await change<Diff>(
          path(plan.id) + "diff",
          {
            ...plan,
            spec: result.spec,
            policyChange: true,
            draft_revision: revision,
            draftUpdatedAt: updatedAt,
            confirmDirect: confirmed,
          },
          "POST",
          signal,
        );
        if (!signal.aborted)
          set({
            result,
            stamp: policyStamp,
            error: policyError
              ? problem(policyError)
              : resolution?.structureValid
                ? ""
                : resolution?.errors
                    .map((e) => e.group + " · " + problem(e.code))
                    .join("，") || "未完成策略组校验",
          });
      } catch (e) {
        if (!signal.aborted) set({ result, error: message(e) });
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [result, blocked, plan, revision, updatedAt, confirmed]);
  return blocked
    ? { error: "", stamp: undefined }
    : checked?.result === result
      ? checked
      : undefined;
}

function Summary({ impact, result }: { impact: Impact; result: Projection }) {
  const [full, expand] = useState(false);
  const removed = result.ruleUpdates.filter((r) => r.next === null);
  const history = result.ruleUpdates.filter(
    (r) => !r.enabled && r.next !== null,
  ).length;
  const first = result.parentUpdates.filter((x) => x.wasFirstChoice);
  return (
    <>
      <p>
        将写入草稿：{impact.isFinal && "替换最终出口 · "}改投{" "}
        {impact.rules.length - removed.length} 处规则
        {history > 0 && "（含 " + history + " 处已停用）"}
        {removed.length > 0 && " · 移除 " + removed.length + " 条可选规则"}
        {" · 更新 " +
          result.parentUpdates.length +
          " 个父组 · 停用「" +
          impact.g.name +
          "」"}
      </p>
      {first.length > 0 && (
        <div className="policy-warn policy-primary">
          首选变更：
          {first
            .slice(0, full ? undefined : 2)
            .map(
              (x) =>
                x.parent.name +
                "（" +
                memberName(impact, x.primary) +
                " → " +
                memberName(impact, x.newFirstChoice) +
                "）",
            )
            .join("、")}
          {first.length > 2 && (
            <button aria-expanded={full} onClick={() => expand(!full)}>
              {full ? "收起" : "+ 其余 " + (first.length - 2) + " 处"}
            </button>
          )}
        </div>
      )}
    </>
  );
}

export function ImpactDrawer({
  snapshot,
  stale,
  layout,
  plan,
  writes,
  close,
}: {
  snapshot: Impact;
  stale: boolean;
  layout?: Layout;
  plan: Plan;
  writes: ReturnType<typeof useDraft>;
  close: () => void;
}) {
  const impact = useMemo(() => {
    if (!layout || snapshot.layout === layout || plan.spec !== snapshot.s)
      return snapshot;
    const { s, all, g } = snapshot;
    return inspect(s, all, g, references(s), layout);
  }, [snapshot, layout, plan]);
  const [selection, set] = useState<Selection>({});
  const [done, finish] = useState(false);
  const leaving = useRef(false);
  const body = useRef<HTMLDivElement>(null),
    cancel = useRef<HTMLButtonElement>(null);
  const { g, ad, pass, isFinal, active, disabled, rules, parents } = impact;
  const result = useMemo(() => project(impact, selection), [impact, selection]);
  const guard =
    writes.reason ||
    (stale || plan.spec !== impact.s ? "草稿已变更，请关闭后重新检查。" : "");
  const checked = useCheck(plan, result, !guard, writes, !!selection.confirmed);
  const check = done ? "" : guard || checked?.error;
  const pending = writes.busy || done;
  const update = (patch: Selection) => {
    if (pending) return;
    writes.clear();
    set((prev) => ({ ...prev, confirmed: false, ...patch }));
  };
  const form = { impact, selection, result, update };
  const errors = result.blockingErrors;
  const blocked = !!errors.length || check !== "";
  function locate() {
    const el =
      body.current?.querySelector<HTMLElement>("[data-invalid=true]") ||
      body.current?.querySelector<HTMLElement>(
        errors[0]?.code === "confirm-direct"
          ? 'input[type="checkbox"]'
          : "select",
      );
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
      block: "center",
    });
  }
  async function apply(allow = false) {
    if (
      leaving.current ||
      !!guard ||
      pending ||
      (!allow && blocked) ||
      plan.spec !== impact.s
    )
      return;
    const saved = await writes.commit(
      allow ? toggleSpec(impact, true) : result.spec,
      allow
        ? "已将广告策略设为 PASS 放行（草稿）"
        : "已将『" +
            g.name +
            "』停用及 " +
            impact.count +
            " 处引用变更写入草稿",
      !allow && selection.confirmed,
      allow ? undefined : checked?.stamp,
    );
    if (saved) finish(true);
  }
  useEffect(() => {
    if (done) cancel.current?.click();
  }, [done]);
  return (
    <Dialog
      title={"停用策略组 · 影响检查与一键处理 · " + g.name}
      drawer
      close={close}
      canDismiss={() => {
        if (writes.busy) return false;
        leaving.current = true;
        return true;
      }}
    >
      <section
        className="nx nx-sheet policy-disable-drawer"
        aria-busy={writes.busy}
      >
        <header>
          <div className="nx-row">
            <h2>停用策略组 · 「{g.name}」</h2>
            <B
              variant="ghost"
              className="btn-icon"
              aria-label="关闭"
              disabled={pending}
              data-dismiss
            >
              <X />
            </B>
          </div>
          <p>影响检查与一键处理 · 一次写入当前分流草稿，发布前可对比或撤销。</p>
          <div className="nx-flow">
            {isFinal && <span className="nx-tag is-warn">最终出口</span>}
            <span className="nx-tag">启用规则 {active}</span>
            <span className="nx-tag">已停用规则 {disabled}</span>
            <span className="nx-tag">父组 {parents.length}</span>
          </div>
        </header>
        <div className="nx-body" ref={body} inert={pending || !!guard}>
          {ad && (
            <section className="policy-disable-banner">
              <Info size={16} />
              <div>
                {pass ? (
                  <p>
                    当前广告策略已处于 PASS
                    放行状态（未拦截广告）。若仍需彻底停用此组，请在下方完成引用处理。
                  </p>
                ) : (
                  <>
                    <p>
                      只需暂停广告拦截？将广告策略设为 PASS
                      放行即可继续匹配后续规则，无需停用此组或改投引用。
                    </p>
                    <B
                      variant="outline"
                      disabled={pending || !!guard}
                      onClick={() => apply(true)}
                    >
                      改为 PASS 放行并保留策略组
                    </B>
                  </>
                )}
              </div>
            </section>
          )}
          {isFinal && <FinalSection {...form} />}
          {!!rules.length && <RulesSection {...form} />}
          {!!parents.length && <ParentSection {...form} />}
        </div>
        <footer>
          <div aria-live="polite" aria-atomic>
            {writes.error || check ? (
              <p className="policy-precheck-alert">{writes.error || check}</p>
            ) : errors.length ? (
              <button className="policy-errors" onClick={locate}>
                尚有 {errors.length} 项约束未通过 · {errors[0].message}
              </button>
            ) : (
              <Summary impact={impact} result={result} />
            )}
          </div>
          <div className="nx-flow">
            {check === undefined && !pending && <small>正在校验…</small>}
            <B
              variant="outline"
              ref={cancel}
              disabled={writes.busy}
              data-dismiss
            >
              取消
            </B>
            <B disabled={pending || blocked} onClick={() => apply()}>
              {writes.busy ? "正在写入…" : "应用到当前草稿并停用"}
            </B>
          </div>
        </footer>
      </section>
    </Dialog>
  );
}
