import { useMonitor } from "./hooks/useMonitor";
import { time } from "./models";
import { trace } from "./chart";
import { NativeSelect, Table } from "./ui/controls";
import { Fields } from "./ui/fields";
export function Monitor({
  host,
  targets,
}: {
  host: string;
  targets: string[];
}) {
  const { range, setRange, source, select, series, info, samples } =
    useMonitor(host);
  const { path, label, dots } = trace(series, source, range);
  return (
    <>
      <div className="line">
        <b>
          {source === "host" ? "CPU 使用率" : source}　{label}
        </b>
        <NativeSelect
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
        </NativeSelect>
        <NativeSelect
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
        </NativeSelect>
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
            {dots.map(({ x, y }, i) => (
              <circle key={i} cx={x} cy={y} r={3} fill="#087e72" />
            ))}
          </svg>
          <p>
            {time(series[0].at)} 至 {time(series.at(-1)!.at)}
          </p>
        </>
      )}
      {samples.length > 0 && (
        <section className="scroll">
          <Table>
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
                  <td data-label="数值">
                    {trace([{ value: s.value, at: 0 }], s.source, "live").label}
                  </td>
                  <td data-label="状态">{s.ok === false ? "异常" : "正常"}</td>
                  <td>
                    {s.detail && (
                      <details>
                        <summary>指标</summary>
                        <Fields value={s.detail} />
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      )}
    </>
  );
}
