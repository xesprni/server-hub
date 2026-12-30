import { monitoring, subscription, releases } from "../client/actions";
import type { RecordItem } from "../models";
export function useDetail(
  id: string,
  current: RecordItem,
  can: (p: string) => boolean,
  actor: string,
) {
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
    save: monitoring.save,
    subscription,
    decide: (action: string) =>
      releases.decide(
        id,
        action,
        action === "inspect" ? current.history?.at(-1)?.task : undefined,
      ),
  };
}
