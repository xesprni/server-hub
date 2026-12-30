import { useState, useEffect } from "react";
import type { Frame, Sample, Point, WindowRow, Trend } from "../models";
import { monitoring } from "../client/actions";
export function useMonitor(host: string) {
  const [range, setRange] = useState("live"),
    [source, select] = useState("host"),
    [history, draw] = useState<Point[]>([]),
    [info, setInfo] = useState(""),
    [samples, setSamples] = useState<Sample[]>([]),
    [recent, setRecent] = useState<Record<string, Point[]>>({});
  useEffect(() => {
    if (range !== "live") return;
    let stop = false,
      ws: WebSocket | undefined,
      timer = 0;
    async function open() {
      try {
        const url = await monitoring.ticket(host);
        if (stop) return;
        ws = new WebSocket(url);
        ws.onopen = () => setInfo("实时采集");
        ws.onmessage = (e) => {
          if (stop) return;
          const frame: Frame = JSON.parse(e.data);
          setRecent((old) => {
            const next = { ...old };
            for (const s of frame.samples)
              next[s.source] = [
                ...(old[s.source] || []).slice(-119),
                { at: frame.at, value: s.value },
              ];
            return next;
          });
          setSamples((old) =>
            Array.from(
              new Map(
                [...old, ...frame.samples].map((s) => [s.source, s]),
              ).values(),
            ),
          );
        };
        ws.onclose = (event) => {
          if (stop) return;
          if (event.code === 1008) {
            setInfo("授权已失效，请刷新");
            setRecent({});
            setSamples([]);
            return;
          }
          setInfo("连接中断，正在重试");
          timer = window.setTimeout(open, 4000);
        };
      } catch {
        if (!stop) setInfo("实时监控暂不可用");
      }
    }
    open();
    return () => {
      stop = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, [host, range]);
  useEffect(() => {
    if (range === "live") return;
    let stop = false;
    draw([]);
    setInfo("读取历史");
    const now = new Date(),
      until = Math.floor(Date.now() / 3600000) * 3600;
    const from =
      range === "month"
        ? Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) / 1000
        : until - Number(range) * 86400;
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
    async function load() {
      if (range === "1") {
        const rows = await monitoring.history<WindowRow[]>(true, qs);
        if (stop) return;
        draw(
          rows.map((r) => {
            const d = JSON.parse(r.detail || "{}"),
              valid = d.valid ?? r.n;
            return {
              at: r.at,
              value: valid ? r.total / valid : null,
              gap: d.window || 300,
            };
          }),
        );
        setInfo("近期汇总 " + rows.length + " 个窗口");
      } else {
        const result = await monitoring.history<Trend>(false, qs);
        if (stop) return;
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
    }
    load().catch(() => {
      if (!stop) setInfo("历史暂不可用");
    });
    return () => {
      stop = true;
    };
  }, [host, range, source]);
  const series = range === "live" ? recent[source] || [] : history;
  return { range, setRange, source, select, series, info, samples };
}
