import { useEffect, useRef, useState } from "react";
import { change, message } from "../../../network/data";
import { Button as B } from "../../../ui/button";
import type { Plan, Spec } from "../../model";
import { path, type Timeline } from "../model";

type Receipt = { before: Plan; after: Plan; revision: number; text: string };
export type Commit = (
  spec: Spec,
  text: string,
  direct?: boolean,
) => Promise<boolean>;

export function useDraft(
  plan: Plan,
  timeline: Timeline | undefined,
  writable: boolean,
  accept: (d: NonNullable<Timeline["draft"]>) => void,
) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, fail] = useState(""),
    [receipt, record] = useState<Receipt>();
  const revision = timeline?.draft?.revision ?? 0;
  const undoable = receipt?.after === plan && receipt.revision === revision;
  useEffect(() => {
    if (!undoable) {
      record(undefined);
      return;
    }
    const timer = setTimeout(() => record(undefined), 5000);
    return () => clearTimeout(timer);
  }, [receipt, undoable]);
  async function write(next: Plan, text?: string, direct = false) {
    if (!writable || lock.current || !timeline) return false;
    lock.current = true;
    setBusy(true);
    fail("");
    try {
      const d = await change<NonNullable<Timeline["draft"]>>(
        path(plan.id) + "draft",
        {
          ...next,
          draft_revision: revision,
          ...(text && { policyChange: true, confirmDirect: direct }),
        },
        "PATCH",
      );
      accept(d);
      record(
        text
          ? { before: plan, after: d.body, revision: d.revision, text }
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
  const commit: Commit = (spec, text, direct) =>
    write({ ...plan, spec }, text, direct);
  return {
    commit,
    busy,
    error,
    clear: () => fail(""),
    save: () => write(plan),
    toast: undoable
      ? { text: receipt.text, undo: () => write(receipt.before), busy }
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
