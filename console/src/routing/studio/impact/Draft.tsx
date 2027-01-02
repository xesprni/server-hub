import { useEffect, useRef, useState } from "react";
import { change, message } from "../../../network/data";
import { Button as B } from "../../../ui/button";
import type { Plan, Spec } from "../../model";
import { useConfirmation } from "../../../ui/confirmation";
import { path, type Timeline, type Diff } from "../model";

import { blockReason, canUndo } from "./scope";

type Receipt = {
  clean: boolean;
  before: Plan;
  after: Plan;
  revision: number;
  text: string;
};
export type Commit = (
  spec: Spec,
  text: string,
  direct?: boolean,
  policyStamp?: string,
) => Promise<boolean>;

export function useDraft(
  plan: Plan,
  timeline: Timeline | undefined,
  writable: boolean,
  dirty: boolean,
  current: Plan,
  baseline: Plan,
  accept: (d: Timeline["draft"]) => void,
) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, fail] = useState(""),
    [receipt, record] = useState<Receipt>();
  const revision = timeline?.draft?.revision ?? 0;
  const updatedAt = timeline?.draft?.updated_at ?? null;
  const reason = blockReason(
    writable,
    dirty,
    current.revision === plan.revision,
  );
  const undoable = !reason && !!receipt && canUndo(plan, revision, receipt);
  useEffect(() => {
    if (!undoable) {
      record(undefined);
      return;
    }
    const timer = setTimeout(() => record(undefined), 5000);
    return () => clearTimeout(timer);
  }, [receipt, undoable]);
  async function write(
    next: Plan,
    text?: string,
    direct = false,
    policyStamp?: string,
    undoToPublished = false,
  ) {
    if ((text || undoToPublished) && reason) {
      fail(reason);
      return false;
    }
    if (!writable || lock.current || !timeline) return false;
    lock.current = true;
    setBusy(true);
    fail("");
    try {
      const d = await change<NonNullable<Timeline["draft"]> | null>(
        path(plan.id) + "draft",
        {
          ...next,
          draft_revision: revision,
          draftUpdatedAt: updatedAt,
          policyStamp,
          undoToPublished,
          ...(text && { policyChange: true, confirmDirect: direct }),
        },
        "PATCH",
      );
      accept(d ?? undefined);
      record(
        text && d
          ? {
              before: baseline,
              after: d.body,
              revision: d.revision,
              text,
              clean: !timeline.draft,
            }
          : undefined,
      );
      return true;
    } catch (e) {
      if ((e as { status?: number })?.status === 409) record(undefined);
      fail(message(e));
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const commit: Commit = (spec, text, direct, policyStamp) =>
    write({ ...baseline, spec }, text, direct, policyStamp);
  return {
    commit,
    writable,
    reason,
    revision,
    updatedAt,
    dirty,
    busy,
    error,
    clear: () => fail(""),
    save: () => write(plan),
    toast: undoable
      ? {
          text: receipt.text,
          undo: () =>
            write(receipt.before, undefined, false, undefined, receipt.clean),
          busy,
        }
      : undefined,
  };
}
export function DraftToast({
  text,
  undo,
  busy,
  compare,
}: {
  text: string;
  undo: () => void;
  busy: boolean;
  compare: () => void;
}) {
  return (
    <div role="status" className="nx-flow policy-toast">
      <span>{text}</span>
      <B variant="ghost" onClick={compare}>
        {text.includes("PASS") ? "查看差异" : "查看语义差异"}
      </B>
      <B variant="outline" onClick={undo} disabled={busy}>
        撤销
      </B>
    </div>
  );
}

export function DraftGuard({
  writes,
  discard,
  legacy,
}: {
  writes: ReturnType<typeof useDraft>;
  discard: () => void;
  legacy: boolean;
}) {
  const { ask, dialog: confirmation } = useConfirmation();
  return (
    <>
      {confirmation}
      {writes.reason && (
        <div role="status" className="nx-row nx-note policy-guard">
          <span>{writes.reason}</span>
          {writes.writable && writes.dirty && (
            <B
              variant="outline"
              onClick={async () => {
                if (await ask("放弃本地未保存的编辑，恢复到上次保存的版本？"))
                  discard();
              }}
            >
              放弃未保存的编辑
            </B>
          )}
        </div>
      )}
      {legacy && (
        <small className="nx-note">
          此方案使用旧版策略映射。操作开关时会将映射转换为独立策略组并写入草稿。
        </small>
      )}
    </>
  );
}

export function useDraftDiff(
  plan: Plan,
  timeline: Timeline | undefined,
  dirty: boolean,
  fail: (message: string) => void,
) {
  const [result, preview] = useState<{ plan: Plan; diff: Diff }>();
  const base = path(plan.id);
  useEffect(() => {
    if (!timeline) return;
    const c = new AbortController();
    preview(undefined);
    fail("");
    const timer = setTimeout(
      () =>
        change<Diff>(base + "diff", { ...plan }, "POST", c.signal)
          .then((r) => {
            if (!c.signal.aborted) preview({ plan, diff: r });
          })
          .catch((e) => {
            if (!c.signal.aborted) fail("校验未完成 · " + message(e));
          }),
      280,
    );
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [plan, timeline, base, fail]);
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [dirty]);

  return result?.plan === plan ? result.diff : undefined;
}
