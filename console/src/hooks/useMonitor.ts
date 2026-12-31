import { phrase } from "../locale";
import { useEffect, useState } from "react";
import type { Frame } from "../models";
import { monitoring, type Observation } from "../monitor/api";
export function useMonitor(host: string) {
  const [range, setRange] = useState("24"),
    [points, draw] = useState<Observation[]>([]),
    [info, notify] = useState(""),
    [revision, retry] = useState(0);
  const [axis, bounds] = useState([0, 1]);
  useEffect(() => {
    let closed = false,
      ws: WebSocket | undefined,
      timer = 0,
      delay = 2000;
    const now = Math.floor(Date.now() / 1000);
    draw([]);
    function reconnect() {
      if (closed) return;
      notify(phrase("实时连接中断，正在重试"));
      timer = window.setTimeout(open, delay);
      delay = Math.min(delay * 2, 30000);
    }
    async function open() {
      try {
        const url = await monitoring.ticket(host);
        if (closed) return;
        ws = new WebSocket(url);
        ws.onopen = () => {
          if (!closed) {
            delay = 2000;
            notify(phrase("实时已连接，等待新数据"));
          }
        };
        ws.onmessage = (e) => {
          if (closed) return;
          const frame: Frame = JSON.parse(e.data);
          draw((old) =>
            [
              ...old.filter((o) => o.at >= frame.at - 900),
              ...frame.samples.map((s) => ({ ...s, at: frame.at })),
            ].slice(-8000),
          );
          bounds([frame.at - 900, frame.at]);
          notify(phrase("实时 · 最近 15 分钟"));
        };
        ws.onclose = (e) => {
          if (closed) return;
          if (e.code === 1008) {
            draw([]);
            notify(phrase("授权失效，请刷新后重新连接"));
            return;
          }
          reconnect();
        };
      } catch {
        if (!closed) {
          draw([]);
          reconnect();
        }
      }
    }
    if (range === "live") {
      bounds([now - 900, now]);
      notify(phrase("正在连接…"));
      open();
    } else {
      const hours = Number(range),
        until = hours > 24 ? Math.floor(now / 3600) * 3600 : now,
        from = until - hours * 3600;
      bounds([from, until]);
      notify(phrase("正在读取历史…"));
      monitoring
        .trends(host, from, until)
        .then((rows) => {
          if (closed) return;
          draw(rows);
          notify(
            rows.length
              ? (hours > 744
                  ? phrase("长周期抽样")
                  : hours > 24
                    ? phrase("小时汇总")
                    : phrase("近期汇总")) +
                  phrase("，空白处为缺测，辅助指标取窗口末次读数")
              : phrase("此时段暂无历史样本"),
          );
        })
        .catch(() => {
          if (!closed) notify(phrase("历史暂不可用，请重试"));
        });
    }
    return () => {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, [host, range, revision]);
  return {
    range,
    setRange,
    points,
    info,
    axis,
    reload: () => retry((x) => x + 1),
  };
}
