import { useState } from "react";
import { useQuery } from "../hooks/useQuery";
import { QueryState } from "../ui/QueryState";
import { Button } from "../ui/button";
import { phrase, txt } from "../locale";
import { localTime, zone } from "../presentation/terms";
import { EmptyRecords } from "../ui/status";

type Report = {
  id: number;
  node: number;
  at: number;
  received: number;
  billed_at: number;
  unkeyed: boolean;
  clock_skew: boolean;
};
// The Hub parses both fields as signed i64. Preserve exact decimal strings
// rather than rounding large identifiers through JavaScript Number.
function positive(value: string) {
  return (
    /^[1-9]\d*$/.test(value) &&
    value.length <= 19 &&
    BigInt(value) <= 9223372036854775807n
  );
}

export default function Reports({ refreshAt }: { refreshAt: number }) {
  const params = new URLSearchParams(location.search);
  const query = new URLSearchParams();
  const [node, change] = useState(params.get("node")?.trim() ?? "");
  const [invalid, flag] = useState(false);
  let invalidLink = false;
  for (const k of ["node", "before"]) {
    const values = params
      .getAll(k)
      .map((v) => v.trim())
      .filter(Boolean);
    if (!values.length) continue;
    if (values.length > 1 || !positive(values[0])) invalidLink = true;
    else query.set(k, values[0]);
  }
  const url = "/traffic/reports" + (query.size ? "?" + query : "");
  const page = useQuery<Report[]>(invalidLink ? undefined : url, refreshAt);
  const last = page.data?.at(-1);
  const next = new URLSearchParams(query);
  next.set("view", "reports");
  if (last) next.set("before", String(last.id));
  return (
    <section>
      <p className="record-note">
        {txt(
          "报告只提供计费元数据，不返回原始字节明细或事件键内容。偏差为接收时间减去上报时间。",
          "Reports contain billing metadata only. Raw bytes and event key values are unavailable. Offset is receipt minus source time.",
        )}{" "}
        · {zone}
      </p>
      <form
        className="actions"
        onSubmit={(e) => {
          e.preventDefault();
          const id = node.trim();
          if (id && !positive(id)) {
            flag(true);
            return;
          }
          const params = new URLSearchParams({ view: "reports" });
          if (id) params.set("node", id);
          location.assign("/traffic?" + params);
        }}
      >
        <input
          name="node"
          type="text"
          inputMode="numeric"
          aria-invalid={invalid || undefined}
          placeholder={phrase("节点编号")}
          aria-label={phrase("节点编号")}
          value={node}
          onChange={(e) => {
            change(e.target.value);
            flag(false);
          }}
        />
        <Button>{txt("查询", "Search")}</Button>
        <a href="/traffic?view=reports">{txt("清除筛选", "Clear filters")}</a>
      </form>
      {(invalidLink || invalid) && (
        <p role="alert">
          {txt(
            "节点编号和翻页游标必须为正整数。请修改节点编号后重新查询，或清除筛选。",
            "Node ID and page cursor must be positive integers. Correct the ID and search again, or clear filters.",
          )}
        </p>
      )}
      <QueryState state={page} />
      {page.data &&
        (!page.data.length ? (
          <EmptyRecords title={txt("暂无原始报告", "No reports")} />
        ) : (
          <div className="scroll">
            <table className="data-table">
              <thead>
                <tr>
                  {[
                    txt("报告号", "Report"),
                    phrase("节点"),
                    txt("上报时间", "Reported"),
                    txt("接收时间", "Received"),
                    txt("计费时间", "Billed"),
                    txt("时钟偏差", "Offset"),
                    txt("稳定事件键", "Event key"),
                  ].map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {page.data.map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td>
                    <td>{r.node}</td>
                    <td>{localTime(r.at)}</td>
                    <td>{localTime(r.received)}</td>
                    <td>{localTime(r.billed_at)}</td>
                    <td className={r.clock_skew ? "attention" : ""}>
                      {r.received > r.at ? "+" : ""}
                      {r.received - r.at}s{" "}
                      {r.clock_skew && txt("偏差异常", "Clock skew")}
                    </td>
                    <td className={r.unkeyed ? "attention" : ""}>
                      {r.unkeyed
                        ? txt("无键上报", "Keyless")
                        : txt("有稳定键", "Keyed")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      <div className="actions">
        {query.has("before") && (
          <Button variant="outline" onClick={() => history.back()}>
            {phrase("返回上一页")}
          </Button>
        )}
        {last && (
          <a className="btn btn-secondary" href={"?" + next}>
            {phrase("下一页")}
          </a>
        )}
      </div>
    </section>
  );
}
