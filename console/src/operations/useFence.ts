import { useState } from "react";
import { request } from "../api";
import { txt } from "../locale";

export type FenceTarget = {
  host: string;
  task: string;
  release?: string;
  service?: string;
  prior?: { by: string; evidence: string; rev?: number };
};
type Receipt = { state: string; requires_second_admin?: boolean };

export function useFence(target: FenceTarget) {
  const [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [receipt, record] = useState<Receipt>();
  async function submit(service: string, evidence: string) {
    if (busy || receipt) return;
    wait(true);
    fail("");
    const { host, task, release } = target;
    const body = { host, service, isolated: true, evidence_sha256: evidence };
    try {
      const r = release
        ? await request<Receipt>("/releases/" + release + "/decisions", {
            ...body,
            task: Number(task),
            action: "fence",
          })
        : await request<Receipt>("/tasks/" + task + "/fence", body);
      if (
        (r.requires_second_admin === true && r.state === "unknown") ||
        (!r.requires_second_admin &&
          r.state === (release ? "aborted" : "resolved"))
      )
        record(r);
      else
        fail(
          txt(
            "状态未确认，请重新查询原记录。",
            "Unconfirmed state. Check the original record.",
          ),
        );
    } catch (e) {
      fail(
        (e as { status?: number }).status === 409
          ? txt(
              "核签被拒绝。请复查未知状态、主机撤销、任务期限和目标。",
              "Attestation rejected. Recheck uncertainty, revocation, deadline and target.",
            )
          : String(e),
      );
    } finally {
      wait(false);
    }
  }
  return { busy, error, receipt, submit };
}
