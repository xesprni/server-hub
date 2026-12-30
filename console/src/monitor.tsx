import { useMonitor } from "./hooks/useMonitor";
import { time } from "./api";
export function Monitor({
  host,
  targets,
}: {
  host: string;
  targets: string[];
}) {
  const { range, setRange, source, select, series, info, samples } =
    useMonitor(host);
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
