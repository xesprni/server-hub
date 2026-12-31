import { useState } from "react";
import { txt, phrase } from "../../locale";
import { useQuery } from "../../hooks/useQuery";
import { QueryState } from "../../ui/QueryState";
import { Dialog } from "../../ui/controls";
import { Button } from "../../ui/button";
import { Fields } from "../../ui/fields";
import type { Snapshot } from "../../telemetry";
import type { Row } from "../../models";

type Summary = {
  hours: number;
  missing: number;
  coverage: number;
  success: number | null;
  bytes: number;
  rows: { at: number; missing: boolean }[];
};
type Metric = {
  hour?: number;
  at?: number;
  data?: Row;
  n?: number;
  total?: number;
  failed?: number;
  bytes?: number;
  peak?: number;
  detail?: string;
};
const utc = (at: number) => new Date(at * 1000).toISOString().slice(0, 16);
const currentHour = () => Math.floor(Date.now() / 3600000) * 3600;
const pct = (v: number | null) =>
  v == null ? "—" : (v * 100).toFixed(1) + "%";
export default function History({
  host,
  close,
}: {
  host: Snapshot;
  close: () => void;
}) {
  const title = txt(
    "历史指标与小时汇总",
    "Historical metrics & hourly summary",
  );
  const [range, set] = useState(() => {
    const hour = currentHour();
    return {
      source: "host",
      from: hour - 86400,
      until: hour,
      step: "5m",
      hour,
    };
  });
  const [error, fail] = useState(false),
    [page, turn] = useState(0);
  const params = new URLSearchParams({
    host: host.id,
    source: range.source,
    from: String(range.from),
    until: String(range.until),
  });
  const start = Math.ceil(range.from / 3600) * 3600,
    end = Math.min(range.hour, Math.floor(range.until / 3600) * 3600);
  const rounded = new URLSearchParams(params);
  rounded.set("from", String(start));
  rounded.set("until", String(end));
  const summary = useQuery<Summary>(
    end > start ? "/metrics/summary?" + rounded : undefined,
  );
  if (range.step === "5m") params.set("step", "5m");
  const result = useQuery<Metric[]>("/metrics?" + params);
  const size = 48;
  const s = summary.data;
  return (
    <Dialog drawer title={title} close={close}>
      <section className="dialog metric-history">
        <h2>
          {title}
          <Button variant="ghost" data-dismiss>
            {phrase("关闭")}
          </Button>
        </h2>
        <form
          className="history-query"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const time = (name: string) =>
              Date.parse(fd.get(name) + "Z") / 1000;
            const from = time("from"),
              until = time("until");
            const source = String(fd.get("source")).trim(),
              step = String(fd.get("step"));
            if (
              !Number.isSafeInteger(from) ||
              !Number.isSafeInteger(until) ||
              from < 0 ||
              until <= from ||
              until - from > 366 * 86400 ||
              !source
            ) {
              fail(true);
              return;
            }
            fail(false);
            turn(0);
            set({ from, until, source, step, hour: currentHour() });
          }}
        >
          <label>
            {txt("来源", "Source")}
            <input
              name="source"
              list="sources"
              required
              pattern="[a-zA-Z0-9_.\-]+"
              maxLength={80}
              defaultValue="host"
            />
            <datalist id="sources">
              {["host", ...(host.probes ?? [])].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </datalist>
          </label>
          <label>
            {txt("行粒度", "Resolution")}
            <select name="step">
              <option value="5m">
                {txt("近期原窗口", "Recent windows")} · 5m
              </option>
              <option value="hourly">
                {txt("小时归档", "Hourly archive")}
              </option>
            </select>
          </label>
          <label>
            {txt("开始", "From")} UTC
            <input
              type="datetime-local"
              required
              name="from"
              defaultValue={utc(range.from)}
            />
          </label>
          <label>
            {txt("截止", "Until")} UTC
            <input
              type="datetime-local"
              required
              name="until"
              defaultValue={utc(range.until)}
            />
          </label>
          <Button>{txt("查询", "Query")}</Button>
        </form>
        {error && (
          <p role="alert">
            {txt(
              "时间范围须为正且不超过 366 天。",
              "Choose a positive range up to 366 days.",
            )}
          </p>
        )}
        <h3>
          {range.source} · {txt("完整 UTC 小时", "Complete UTC hours")}
        </h3>
        {end <= start ? (
          <p>{txt("未包含已结束的整点区间", "No complete hours in range")}</p>
        ) : (
          <p className="hint">
            {utc(start)} — {utc(end)}
          </p>
        )}
        <QueryState state={summary} />
        {s && (
          <>
            <dl className="history-summary">
              {[
                [txt("缺测小时", "Missing hours"), s.missing + " / " + s.hours],
                [txt("覆盖率", "Coverage"), pct(s.coverage)],
                [txt("成功率", "Success"), pct(s.success)],
                [txt("字节合计", "Bytes"), s.bytes.toLocaleString()],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {!!s.missing && (
              <details>
                <summary>{txt("缺测时段", "Missing intervals")}</summary>
                <p>
                  {s.rows
                    .filter((r) => r.missing)
                    .map((r) => utc(r.at))
                    .join(" · ")}
                </p>
              </details>
            )}
          </>
        )}
        <h3>
          {range.step === "5m"
            ? txt("近期原窗口", "Recent windows")
            : txt("小时归档", "Hourly archive")}
        </h3>
        <QueryState state={result} />
        {result.data &&
          (!result.data.length ? (
            <p>{phrase("尚无记录")}</p>
          ) : (
            <>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      {[
                        "UTC",
                        txt("样本", "Samples"),
                        txt("失败", "Failed"),
                        txt("字节", "Bytes"),
                        txt("详情", "Details"),
                      ].map((k) => (
                        <th key={k}>{k}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.data
                      .slice(page * size, (page + 1) * size)
                      .map((r) => {
                        const data = r.data ?? r;
                        const at = r.at ?? r.hour!;
                        return (
                          <tr key={at}>
                            <td>{utc(at)}</td>
                            <td>{String(data.n ?? "—")}</td>
                            <td>{String(data.failed ?? "—")}</td>
                            <td>{String(data.bytes ?? "—")}</td>
                            <td>
                              <details>
                                <summary>{phrase("查看")}</summary>
                                <Fields value={data} />
                              </details>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
              <div className="actions">
                <Button
                  variant="outline"
                  disabled={!page}
                  onClick={() => turn(page - 1)}
                >
                  {phrase("返回上一页")}
                </Button>
                {page + 1} / {Math.ceil(result.data.length / size)}
                <Button
                  variant="outline"
                  disabled={(page + 1) * size >= result.data.length}
                  onClick={() => turn(page + 1)}
                >
                  {phrase("下一页")}
                </Button>
              </div>
            </>
          ))}
      </section>
    </Dialog>
  );
}
