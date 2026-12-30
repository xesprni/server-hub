import { useState, useEffect } from "react";
import { type Row } from "../api";
import { monitoring } from "../client/actions";
export function useMonitor(host: string) {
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
        const url = await monitoring.ticket(host);
        if (stop) return;
        ws = new WebSocket(url);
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
        const result = await monitoring.history(short, qs);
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

  return { range, setRange, source, select, series, info, samples };
}
