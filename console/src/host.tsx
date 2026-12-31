import { Files } from "./operations/Files";
import { Recovery } from "./operations/Recovery";
import { Services } from "./operations/Services";
import { Capabilities } from "./operations/Capabilities";
import { phrase } from "./locale";
import type { Host as HostData } from "./models";
import type { Run } from "./forms-model";

import { useHost } from "./hooks/useHost";
import { useConfirmation } from "./ui/confirmation";
import { Button } from "./ui/button";
export function Host({
  h,
  can: granted,
  run,
}: {
  h: HostData;
  can: (p: string) => boolean;
  run: Run;
}) {
  const can = (p: string) =>
    granted(p) &&
    (p === "admin" ||
      p === "adopt" ||
      (!h.revoked && h.caps.includes(p) && h.policy.includes(p)));
  const { ask, dialog } = useConfirmation();
  const context = useHost(h, ask);
  const { items, adopt, loadingError, runTask } = context;
  return (
    <>
      {dialog}
      <Capabilities h={h} />
      <div className="actions host-actions">
        {[
          ["monitor", "summary", phrase("系统概况")],
          ["diagnose", "processes", phrase("进程")],
          ["diagnose", "network", phrase("网络")],
          ["discover", "discover", phrase("发现服务")],
        ].map(
          ([p, k, label]) =>
            can(p) && (
              <Button
                key={k}
                variant="outline"
                onClick={() => run(() => runTask(k))}
              >
                {label}
              </Button>
            ),
        )}
      </div>
      <Services
        {...{ h, items, loadingError, adopt, runTask, ask, can, run }}
        configure={(service) => {
          if (context.service !== service) context.setService(service);
          document
            .getElementById("service-files")
            ?.scrollIntoView({ block: "center" });
          document
            .querySelector<HTMLInputElement>("#service-files input")
            ?.focus({ preventScroll: true });
        }}
      />
      {(can("read") || can("write")) && (
        <Files context={context} read={can("read")} write={can("write")} />
      )}
      {(granted("admin") ||
        can("control") ||
        (can("read") && can("write"))) && (
        <Recovery h={h} context={context} run={run} admin={granted("admin")} />
      )}
    </>
  );
}
