import { useAccess } from "../shell/Access";
import { useState } from "react";
import { txt, phrase } from "../locale";
import { useQuery } from "../hooks/useQuery";
import type { useDetail } from "../hooks/useDetail";
import type { Run, Form } from "../forms-model";
import type { Snapshot } from "../telemetry";
import type { RecordItem, Row } from "../models";
import { Fields } from "../ui/fields";
import { Button } from "../ui/button";
import { QueryState } from "../ui/QueryState";
import { Usage } from "../monitor/fleet/Machine";
import { localTime } from "../presentation/terms";
import { present } from "../presentation/records";
export function Context({
  tab,
  host,
  details,
  run,
  edit,
  canEdit,
}: {
  tab: string;
  host: Snapshot;
  details: ReturnType<typeof useDetail>;
  run: Run;
  edit: (f: Form) => void;
  canEdit: boolean;
}) {
  const [pages, turn] = useState<string[]>([""]);
  const id = encodeURIComponent(host.id);
  const { canOpen, me } = useAccess();
  // With unrestricted menus, monitor-only readers still have the original
  // read-only policy summary. A restricted menu can hide either half.
  const policy = tab === "alerts" && (!me?.menus?.length || canOpen("alerts"));
  const incidents = tab === "alerts" && canOpen("notifications");
  const events = useQuery<Row[]>(
    incidents ? "/incidents?host=" + id : undefined,
  );
  const rules = useQuery<{ rules: Row; revision: number; synced: boolean }>(
    policy ? "/alert-rules?host=" + id : undefined,
  );
  const releases = useQuery<RecordItem[]>(
    tab === "deployments" ? "/releases" + pages.at(-1) : undefined,
  );
  if (tab === "deployments") {
    const matched = releases.data?.filter((r) =>
      r.plan?.targets.some((t) => t.host === host.id),
    );
    return (
      <section>
        <h2>{txt("关联发布", "Related releases")}</h2>
        <QueryState state={releases} />
        {matched && !matched.length && (
          <p>
            {txt("本页没有关联发布。", "No related releases on this page.")}
          </p>
        )}
        {!!matched?.length && (
          <div className="scroll">
            <table>
              <tbody>
                {matched.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <a href={"/releases/" + r.id}>#{r.id}</a>
                    </td>
                    <td>{String(r.scope)}</td>
                    <td>{r.actor}</td>
                    <td>{present("state", r.state, r, "releases").text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="actions">
          {pages.length > 1 && (
            <Button variant="outline" onClick={() => turn(pages.slice(0, -1))}>
              {phrase("返回上一页")}
            </Button>
          )}
          {releases.data?.length === 100 && (
            <Button
              variant="outline"
              onClick={() =>
                turn([...pages, "?before=" + releases.data!.at(-1)!.id])
              }
            >
              {phrase("下一页")}
            </Button>
          )}
        </div>
      </section>
    );
  }
  if (tab === "billing")
    return (
      <section>
        <div className="line">
          <h2>{phrase("本期流量")}</h2>
          {canEdit && (
            <>
              <Button
                variant="outline"
                onClick={() => details.editTraffic(edit)}
              >
                {phrase("月流量设置")}
              </Button>
              <Button
                variant="outline"
                onClick={() => details.editRules(edit, "asset")}
              >
                {phrase("地区与续费")}
              </Button>
            </>
          )}
        </div>
        <Usage h={host} />
        <Fields value={host.traffic} />
        <h2>{txt("地区、坐标与续费", "Region, coordinates and renewal")}</h2>
        <Fields value={host.asset} />
      </section>
    );
  return (
    <section>
      <div className="line">
        {policy && <h2>{txt("当前策略", "Current policy")}</h2>}
        <Button variant="outline" onClick={() => run(details.capacity)}>
          {phrase("监控用量")}
        </Button>
        {incidents && (
          <Button variant="outline" onClick={() => run(details.events)}>
            {phrase("告警事件")}
          </Button>
        )}
      </div>
      <QueryState state={rules} />
      {rules.data && <Fields value={rules.data} />}
      {incidents && <h2>{txt("近期事件", "Recent incidents")}</h2>}
      <QueryState state={events} />
      {events.data?.length === 0 && <p>{phrase("尚无记录")}</p>}
      {!!events.data?.length && (
        <div className="scroll">
          <table>
            <tbody>
              {events.data.map((r, i) => (
                <tr key={i}>
                  <td>{localTime(r.at)}</td>
                  <td>{String(r.source)}</td>
                  <td>
                    {present("status", r.status, r, "notifications").text}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
