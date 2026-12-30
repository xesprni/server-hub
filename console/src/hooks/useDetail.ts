import { useState } from "react";
import type { Form } from "../forms-model";
import { monitoring, subscription, releases } from "../client/actions";
import type { RecordItem } from "../models";
export function useDetail(
  id: string,
  current: RecordItem,
  can: (p: string) => boolean,
  actor: string,
) {
  const [ruleError, fail] = useState("");
  const plan = current.plan,
    own = current.actor === actor,
    exception = !!plan?.exception;
  const actions: string[] = [];
  if (current.state === "pending" && !own) {
    if (can("approve")) actions.push("approve");
    if (exception && can("exception")) actions.push("exception");
    if (can("approve") || (exception && can("exception")))
      actions.push("reject");
  }
  if (can("deploy")) {
    if (
      current.state === "approved" &&
      current.approvals?.approve?.by !== actor
    )
      actions.push("start");
    if (current.state === "paused" || current.state === "blocked") {
      actions.push("retry");
      if (current.state !== "blocked") actions.push("skip");
      if (!exception) actions.push("rollback");
      actions.push("abort");
    }
    if (current.state === "unknown") actions.push("inspect");
  }
  return {
    actions,
    events: () => monitoring.events(id),
    capacity: () => monitoring.capacity(id),
    ruleError,
    async editRules(edit: (v: Form) => void) {
      fail("");
      if (!can("rules")) return;
      try {
        const { rules, revision } = await monitoring.rules(id);
        const defaults = {
          idle: 60,
          fast: 2,
          offline: 180,
          failures: 3,
          recipient: "default",
          priority: "warning",
          targets: {},
          probes: [],
          resources: [],
          channels: ["webhook", "smtp", "telegram"],
          recovery: true,
          muteUntil: 0,
        };
        const values = Object.fromEntries(
          Object.entries(defaults).map(([key, value]) => [
            key,
            rules[key] ?? value,
          ]),
        );
        if (typeof rules.max === "number") values.max = rules.max;
        edit({
          title: "配置监控规则",
          path: "/alert-rules",
          values,
          send: (v) => monitoring.save(id, { ...rules, ...v }, revision),
        });
      } catch {
        fail("无法读取当前规则，未打开编辑器。请检查授权或重试。");
      }
    },
    subscription,
    decide: (action: string) =>
      releases.decide(
        id,
        action,
        action === "inspect" ? current.history?.at(-1)?.task : undefined,
      ),
  };
}
