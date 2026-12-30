import { useEffect, useState } from "react";
import { type Row, request, time, monitor } from "./api";
export function Monitor({
  host,
  targets,
}: {
  host: string;
  targets: string[];
}) {
  const [range, setRange] = useState("live"),
    [source, select] = useState("host"),
    [series, draw] = useState<Row[]>([]),
    [info, setInfo] = useState(""),
    [samples, setSamples] = useState<Row[]>([]);
  useEffect(() => {
    let ws: WebSocket | undefined,
      stop = false,
      reconnect = 0;
    draw([]);
    setSamples([]);
    setInfo("等待数据");
    const open = async () => {
      try {
        const { ticket } = await request("/monitor-ticket", { host });
        if (stop) return;
        ws = new WebSocket(
          monitor.replace(/^http/, "ws") + "/live?ticket=" + ticket,
        );
        ws.onopen = () => setInfo("实时采集");
        ws.onmessage = (e) => {
          const frame = JSON.parse(e.data);
          const entry = frame.samples.find((v: Row) => v.source === source);
          if (entry)
            draw((list) => [
              ...list.slice(-119),
              { at: frame.at, value: entry.value },
            ]);
          setSamples((old) =>
            Array.from(
              new Map(
                [...old, ...frame.samples].map((v) => [v.source, v]),
              ).values(),
            ),
          );
        };
        ws.onclose = () => {
          if (!stop) {
            setInfo("连接中断，正在重试");
            reconnect = window.setTimeout(open, 4000);
          }
        };
      } catch {
        if (!stop) setInfo("实时监控暂不可用");
      }
    };
    const load = async () => {
      const now = new Date();
      const until = Math.floor(Date.now() / 3600000) * 3600;
      const from =
        range === "month"
          ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) / 1000
          : until - Number(range) * 86400;
      const short = range === "1";
      if (from === until) {
        setInfo("本月首个小时尚未完成");
        return;
      }
      const qs = new URLSearchParams({
        host,
        source,
        from: String(from),
        until: String(until),
      });
      try {
        const result = await request(
          (short ? "/metrics?step=5m&" : "/metrics/summary?") + qs,
        );
        if (stop) return;
        if (short) {
          draw(result.map((r: Row) => ({ at: r.at, value: r.total / r.n })));
          setInfo("近期汇总 " + result.length + " 个窗口");
        } else {
          draw(result.rows);
          setInfo(
            "覆盖 " +
              (100 * result.coverage).toFixed(1) +
              "%　缺测 " +
              result.missing +
              " 小时　" +
              (source === "host"
                ? "流量 " + result.bytes.toLocaleString() + " B"
                : result.success === null
                  ? "暂无探测"
                  : "成功率 " + (result.success * 100).toFixed(2) + "%") +
              "（截至最近整点）",
          );
        }
      } catch {
        if (!stop) setInfo("历史暂不可用");
      }
    };
    if (range === "live") open();
    else load();
    return () => {
      stop = true;
      clearTimeout(reconnect);
      ws?.close();
    };
  }, [host, range, source]);
  const max =
    source === "host" ? 100 : Math.max(1, ...series.map((x) => x.value || 0));
  const path = series
    .map((r, i) =>
      r.value == null
        ? ""
        : (i && series[i - 1].value != null ? "L" : "M") +
          [
            (i * 600) / Math.max(1, series.length - 1),
            110 - (r.value * 100) / max,
          ].join(","),
    )
    .join(" ");
  return (
    <>
      <div className="line">
        <b>
          {source === "host" ? "CPU 使用率" : source}　
          {series.at(-1)?.value?.toFixed(1) ?? "—"}
          {source === "host" ? "%" : " ms"}
        </b>
        <select
          aria-label="指标来源"
          value={source}
          onChange={(e) => select(e.target.value)}
        >
          {[
            ...new Set([
              "host",
              ...targets,
              ...samples.map((s) => s.source),
              source,
            ]),
          ].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select
          aria-label="历史范围"
          value={range}
          onChange={(e) => setRange(e.target.value)}
        >
          <option value="live">实时</option>
          <option value="1">24 小时</option>
          <option value="month">本月（UTC）</option>
          <option value="31">31 天</option>
          <option value="45">45 天</option>
          <option value="365">一年</option>
        </select>
      </div>
      <p>{info}</p>
      {series.length > 0 && (
        <>
          <svg
            viewBox="0 0 600 120"
            className="w-full bg-teal-50"
            aria-label="趋势，缺测断开"
          >
            <path fill="none" stroke="#087e72" strokeWidth="1.5" d={path} />
          </svg>
          <p>
            {time(series[0].at)} 至 {time(series.at(-1)!.at)}
          </p>
        </>
      )}
      {samples.length > 0 && (
        <section className="scroll">
          <table>
            <thead>
              <tr>
                <th>来源</th>
                <th>最新数值</th>
                <th>状态</th>
                <th>详情</th>
              </tr>
            </thead>
            <tbody>
              {samples.map((s) => (
                <tr key={s.source}>
                  <td data-label="来源">{s.source}</td>
                  <td data-label="数值">{s.value}</td>
                  <td data-label="状态">{s.ok === false ? "异常" : "正常"}</td>
                  <td>
                    {s.detail && (
                      <details>
                        <summary>指标</summary>
                        <pre>{JSON.stringify(s.detail, null, 2)}</pre>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
