import { withGaps } from "./monitor/charts/model";
import { phrase } from "./locale";
import {
  bytes,
  format,
  finite,
  lineName,
  targetName,
  type PlotPoint,
  type Snapshot,
} from "./telemetry";
import type { Observation } from "./monitor/api";
export type Plot = {
  label: string;
  points: PlotPoint[];
  unit: string;
  color: string;
  threshold?: number;
  loss?: boolean;
};
type Disk = { size: number; free: number; read?: number; written?: number };
const valid = (v: unknown) => (finite(v) ? v : null);
export const show = (v: number | null, unit: string) =>
  unit === "B/s" ? bytes(v, true) : unit === "B" ? bytes(v) : format(v, unit);
export function series(rows: Observation[], host: Snapshot, live: boolean) {
  const by = new Map<string, Observation[]>();
  for (const s of rows) {
    if (!by.has(s.source)) by.set(s.source, []);
    by.get(s.source)!.push(s);
  }
  const trends: Plot[] = [];
  const teal = "var(--wave)",
    blue = "var(--blue)",
    amber = "var(--amber)";
  function chart(
    label: string,
    unit: string,
    source: string,
    fn: (s: Observation, prev?: Observation) => unknown,
    color = teal,
  ): Plot {
    const samples = by.get(source) || [];
    const times = samples
      .slice(1)
      .map((s, i) => s.at - samples[i].at)
      .sort((a, b) => a - b);
    const interval = live
      ? times[Math.floor((times.length - 1) / 2)] || 60
      : 300;
    const points = samples.map((s, i) => ({
      at: s.at,
      value: valid(fn(s, samples[i - 1])),
      outage: s.detail?.loss === 1 || (s.ok === false && s.value == null),
      gap: Number(s.detail?.window) || interval,
    }));
    return { label, unit, points: withGaps(points), color };
  }
  const hostMetric = (
    name: string,
    unit: string,
    fn: (s: Observation, prev?: Observation) => unknown,
    color?: string,
  ) => {
    trends.push(chart(name, unit, "host", fn, color));
  };
  const disks = (s: Observation): Disk[] =>
    Array.isArray(s.detail?.disk)
      ? s.detail.disk.filter((d) => d && d.size > 0 && d.free >= 0)
      : [];
  const ratio = (v: unknown, all: unknown) =>
    finite(v) && finite(all) && all > 0 ? (100 * v) / all : null;
  hostMetric(phrase("CPU 使用率"), "%", (s) => s.value);
  hostMetric(phrase("内存使用率"), "%", (s) =>
    ratio(s.detail?.ram, s.detail?.memory),
  );
  hostMetric(phrase("磁盘使用率"), "%", (s) =>
    Math.max(...disks(s).map((d) => 100 * (1 - d.free / d.size))),
  );
  hostMetric(phrase("交换分区"), "%", (s) =>
    ratio(s.detail?.swap, s.detail?.swapTotal),
  );
  hostMetric(phrase("网络下载"), "B/s", (s) => s.detail?.rx, blue);
  hostMetric(phrase("网络上传"), "B/s", (s) => s.detail?.tx);
  for (const k of ["read", "written"] as const)
    hostMetric(
      k === "read" ? phrase("磁盘读取") : phrase("磁盘写入"),
      "B/s",
      (s, p) => {
        if (
          !p ||
          s.at <= p.at ||
          s.at - p.at > Number(p.detail?.window ?? 90) * 1.6
        )
          return null;
        const a = disks(p),
          b = disks(s);
        if (
          !a.length ||
          a.length !== b.length ||
          a.some(
            (d, i) =>
              !finite(d[k]) ||
              !finite(b[i][k]) ||
              b[i][k]! < d[k]! ||
              b[i].size !== d.size,
          )
        )
          return null;
        return (
          b.reduce((sum, d, i) => sum + d[k]! - a[i][k]!, 0) / (s.at - p.at)
        );
      },
      blue,
    );
  hostMetric(phrase("系统负载 · 1 分钟"), "", (s) => s.detail?.load);
  for (const [k, n, u] of [
    ["processes", phrase("进程数"), phrase(" 个")],
    ["connections", phrase("TCP 连接"), phrase(" 个")],
    ["gpu", phrase("GPU 使用率"), "%"],
    ["gpu_temperature", phrase("GPU 温度"), " °C"],
    ["vram_bytes", phrase("显存占用"), "B"],
  ]) {
    const plot = chart(
      n,
      u,
      "host",
      (s) => (s.detail?.system as Record<string, unknown>)?.[k],
      blue,
    );
    if (
      plot.points.some((p) => finite(p.value)) ||
      !["vram_bytes", "gpu_temperature"].includes(k)
    )
      trends.push(plot);
  }
  for (const k of by.keys())
    if (k.startsWith("svc-"))
      trends.push(
        chart(targetName(k), " %", k, (s) =>
          finite(s.value) ? s.value * 100 : null,
        ),
      );
  const sources = new Set([
    ...(host.probes || []),
    ...[...by.keys()].filter(
      (k) =>
        k !== "host" && !k.startsWith("resource-") && !k.startsWith("svc-"),
    ),
  ]);
  trends.slice(0, 6).forEach((t, i) => {
    t.color =
      "var(--metric-" + ["cpu", "mem", "disk", "swap", "rx", "tx"][i] + ")";
    if (i < 3) t.threshold = 85;
  });
  const lines = [...sources].map((k, i) => {
    const last = by.get(k)?.at(-1);
    const alias = host.lines?.find((l) => l.source === k)?.carrier;
    const carrier = last?.detail?.carrier;
    return {
      id: k,
      name: lineName(k, typeof carrier === "string" ? carrier : alias),
      latency: {
        ...chart(
          phrase("延迟"),
          " ms",
          k,
          (s) => (s.detail?.loss === 1 ? null : s.value),
          "var(--carrier-" +
            (["ct", "cu", "cm", "bgp"].includes(k)
              ? k
              : ["ct", "cu", "cm", "bgp"][i % 4]) +
            ")",
        ),
        threshold: 150,
      },
      loss: {
        loss: true,
        ...chart(
          phrase("丢包"),
          "%",
          k,
          (s) => (finite(s.detail?.loss) ? s.detail.loss * 100 : null),
          amber,
        ),
      },
    };
  });
  return { lines, trends };
}
