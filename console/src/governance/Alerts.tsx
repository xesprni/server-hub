import { useState } from "react";
import { phrase, txt } from "../locale";
import { type Snapshot, lineName, risk } from "../telemetry";
import { priority } from "../monitor/fleet/metrics";
import { groupName } from "../monitor/fleet/locations";
import { Button } from "../ui/button";
import { NativeSelect } from "../ui/controls";
import { QueryState } from "../ui/QueryState";
import { Dialog } from "../ui/controls";
import { RuleFields } from "../ruleFields";
import { useFormDraft } from "../hooks/useDraft";
import { useRules } from "./useRules";

function Policy({
  host,
  hosts,
  select,
  close,
}: {
  host: Snapshot;
  hosts: Snapshot[];
  select: (id: string) => void;
  close: (updated?: boolean) => void;
}) {
  const { data, error, busy, saved, save, reload } = useRules(host.id, 0);
  const draft = useFormDraft(!!data);
  const title = phrase("配置监控规则");
  const allow = () => !busy && draft.allow();
  return (
    <Dialog title={title} drawer close={close} canDismiss={allow}>
      <section className="dialog">
        <h2>
          {title}
          <Button variant="ghost" data-dismiss>
            {phrase("关闭")}
          </Button>
        </h2>
        <label>
          {txt("应用于", "Apply to")}
          <NativeSelect
            value={host.id}
            onChange={(e) => {
              if (allow()) select(e.target.value);
            }}
            aria-label={phrase("主机")}
          >
            {hosts.map((h) => (
              <option key={h.id}>{h.id}</option>
            ))}
          </NativeSelect>
        </label>
        <p className="hint">
          {groupName(host.grp)} · {phrase("修订版")} {data?.revision ?? "—"} ·{" "}
          {txt(
            "线路必须在本地允许范围内。",
            "Targets must be locally approved.",
          )}
        </p>
        <QueryState
          state={{
            loading: !data && !error,
            error,
            reload: () => {
              if (allow()) reload();
            },
          }}
        />
        {saved && (
          <p role="status">
            {txt("已保存，等待探针同步。", "Saved. Awaiting agent sync.")}
          </p>
        )}
        {data && (
          <form
            className="rule-builder"
            ref={draft.capture}
            onInput={draft.track}
            onChange={draft.track}
            onClick={draft.track}
            onSubmit={async (e) => {
              e.preventDefault();
              if (await save(new FormData(e.currentTarget))) close(true);
            }}
          >
            <RuleFields rules={data.rules} host={host.id} />
            <div className="actions">
              <Button disabled={busy}>{title}</Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (allow()) reload();
                }}
              >
                {txt("重新读取", "Reload rules")}
              </Button>
            </div>
          </form>
        )}
      </section>
    </Dialog>
  );
}
export function Alerts({ hosts }: { hosts: Snapshot[] }) {
  const [id, pick] = useState("");
  const [saved, notice] = useState("");
  const target = hosts.find((h) => h.id === id);
  const [search, find] = useState("");
  const rows = [...hosts]
    .sort((a, b) => priority(b) - priority(a))
    .filter((h) =>
      (h.id + " " + h.grp).toLowerCase().includes(search.toLowerCase()),
    );
  return (
    <>
      <div className="line">
        <h1>{txt("告警规则与通知中心", "Alerts and notifications")}</h1>
        <input
          type="search"
          aria-label={phrase("搜索主机")}
          placeholder={phrase("搜索主机")}
          onChange={(e) => find(e.target.value)}
        />
      </div>
      {saved && (
        <p role="status">
          {saved} ·{" "}
          {txt("已保存，等待探针同步。", "Saved. Awaiting agent sync.")}
        </p>
      )}
      <div className="scroll">
        <table className="data-table">
          <thead>
            <tr>
              {[
                phrase("主机"),
                phrase("主机组"),
                phrase("状态"),
                txt("探测线路", "Paths"),
                txt("离线阈值", "Offline threshold"),
                phrase("操作"),
              ].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((h) => (
              <tr key={h.id} className="interactive" onClick={() => pick(h.id)}>
                <td>{h.id}</td>
                <td>{groupName(h.grp)}</td>
                <td>{risk(h)}</td>
                <td>{h.probes?.map((k) => lineName(k)).join(" · ") || "—"}</td>
                <td>{h.timeout ? h.timeout + " s" : "—"}</td>
                <td>
                  <Button variant="outline">
                    {txt("编辑告警规则", "Edit rules")}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p>{phrase("没有匹配的记录")}</p>}
      </div>
      {target && (
        <Policy
          key={target.id}
          host={target}
          hosts={hosts}
          select={pick}
          close={(updated) => {
            notice(updated ? id : "");
            pick("");
          }}
        />
      )}
    </>
  );
}
