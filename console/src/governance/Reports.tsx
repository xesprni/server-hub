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
export default function Reports() {
  const params = new URLSearchParams(location.search);
  const query = new URLSearchParams();
  for (const k of ["node", "before"])
    if (params.has(k)) query.set(k, params.get(k)!);
  const page = useQuery<Report[]>("/traffic/reports?" + query);
  const last = page.data?.at(-1);
  const next = new URLSearchParams(params);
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
      <form className="actions" method="get" action="/traffic">
        <input type="hidden" name="view" value="reports" />
        <input
          name="node"
          type="number"
          min={1}
          placeholder={phrase("节点编号")}
          aria-label={phrase("节点编号")}
          defaultValue={query.get("node") ?? ""}
        />
        <Button>{txt("查询", "Search")}</Button>
        <a href="/traffic?view=reports">{txt("清除筛选", "Clear filters")}</a>
      </form>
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
