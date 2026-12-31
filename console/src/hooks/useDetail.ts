import { phrase } from "../locale";
import { useState } from "react";
import type { Form } from "../forms-model";
import { monitoring } from "../monitor/api";
import { subscription, releases } from "../client/actions";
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
    if (
      can("approve") &&
      !current.approvals?.approve &&
      (!exception || current.plan?.settings.mode === "approval")
    )
      actions.push("approve");
    if (exception && !current.approvals?.exception && can("exception"))
      actions.push("exception");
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
    async editTraffic(edit: (v: Form) => void) {
      fail("");
      try {
        const { rules, revision } = await monitoring.rules(id);
        const t = rules.traffic as
          | { limit: number; adjust: number; reset: number; warning?: number }
          | undefined;
        edit({
          title: phrase("保存服务器月流量"),
          path: "/alert-rules",
          values: {
            limitGB: (t?.limit ?? 0) / 1e9,
            warning: t?.warning ?? 100,
            reset: t?.reset ?? 1,
            adjustGB: (t?.adjust ?? 0) / 1e9,
            renew: false,
          },
          send: (v) =>
            monitoring.save(
              id,
              {
                ...rules,
                traffic: {
                  limit: Math.round(Number(v.limitGB) * 1e9),
                  reset: v.reset,
                  warning: v.warning,
                  adjust: Math.round(Number(v.adjustGB) * 1e9),
                  renew: v.renew,
                },
              },
              revision,
            ),
        });
      } catch {
        fail(phrase("无法读取当前流量设置，请检查授权。"));
      }
    },
    async editRules(
      edit: (v: Form) => void,
      editor: "rules" | "asset" = "rules",
    ) {
      fail("");
      if (!can("rules")) return;
      try {
        const { rules, revision } = await monitoring.rules(id);
        edit({
          editor,
          host: id,
          title:
            editor === "asset"
              ? phrase("保存地区与续费")
              : phrase("配置监控规则"),
          path: "/alert-rules",
          values: rules,
          send: (v) =>
            monitoring.save(
              id,
              editor === "asset" ? { ...rules, asset: v } : v,
              revision,
            ),
        });
      } catch {
        fail(phrase("无法读取当前规则，请检查授权或重试。"));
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
