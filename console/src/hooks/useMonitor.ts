import { phrase, txt } from "../locale";
import { useState, useEffect } from "react";
import { monitoring, type Observation } from "../monitor/api";
import { useSocket } from "../monitor/useSocket";
import { isFrame } from "../monitor/frames";
import type { Frame } from "../models";
export function useMonitor(host: string, timeout: number, hasReading: boolean) {
  const [range, choose] = useState("24"),
    [points, draw] = useState<Observation[]>([]),
    [axis, bounds] = useState([0, 1]),
    [info, notify] = useState(""),
    [revision, retry] = useState(0),
    [error, fail] = useState<number>();
  const live = range === "live";
  const feed = useSocket<Frame>({
    identity: live ? host + "#" + revision : "",
    ticket: (signal) => monitoring.ticket(host, signal),
    valid: isFrame,
    deadline: 1000 * Math.max(5, timeout),
    clear: () => draw([]),
    revoked: () => fail(403),
    receive(frame) {
      draw((old) =>
        [
          ...old.filter((p) => p.at >= frame.at - 900),
          ...frame.samples.map((s) => ({ ...s, at: frame.at })),
        ].slice(-8000),
      );
      bounds([frame.at - 900, frame.at]);
    },
  });
  useEffect(() => {
    let stopped = false;
    const controller = new AbortController();
    const hours = Number(range),
      now = Math.floor(Date.now() / 1000);
    draw([]);
    fail(undefined);
    if (live) {
      bounds([now - 900, now]);
      return;
    }
    const until = hours > 24 ? Math.floor(now / 3600) * 3600 : now,
      from = until - hours * 3600;
    bounds([from, until]);
    notify(phrase("正在读取历史…"));
    monitoring
      .trends(host, from, until, controller.signal)
      .then((rows) => {
        if (stopped) return;
        draw(rows);
        notify(
          rows.length
            ? (hours > 744
                ? txt("长周期汇总", "Long-range averages")
                : hours > 24
                  ? phrase("小时汇总")
                  : phrase("近期汇总")) +
                txt(
                  "，空白为缺测，圆点标出更高峰值",
                  ". Gaps mean no data. Dots mark peaks.",
                )
            : phrase("此时段暂无历史样本"),
        );
      })
      .catch((e) => {
        if (!stopped) {
          draw([]);
          if (!hasReading && e.status === 409) {
            notify(
              txt(
                "等待监控端同步主机配置",
                "Waiting for host configuration to sync",
              ),
            );
          } else fail(e.status ?? 0);
        }
      });
    return () => {
      stopped = true;
      controller.abort();
    };
  }, [host, range, revision, live, hasReading]);
  const change = (value: string) => {
    if (value === range) return;
    draw([]);
    fail(undefined);
    choose(value);
  };
  return {
    range,
    setRange: change,
    points,
    axis,
    feed,
    error,
    info: !live
      ? info
      : feed.phase === "live"
        ? phrase("实时 · 最近 15 分钟")
        : feed.phase === "waiting"
          ? phrase("实时已连接，等待新数据")
          : phrase("正在连接…"),
    reload: () => {
      draw([]);
      fail(undefined);
      retry((n) => n + 1);
    },
  };
}
