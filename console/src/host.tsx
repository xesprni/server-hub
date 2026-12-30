import { useEffect, useState } from "react";
import { request, task, time, type Row, monitor } from "./api";
import { Button } from "./ui/button";
import type { Form } from "./forms";
export type Run = (fn: () => Promise<any>) => void;
export function Host({
  h,
  can,
  run,
  edit,
}: {
  h: Row;
  can: (p: string) => boolean;
  run: Run;
  edit: (f: Form) => void;
}) {
  const [items, setItems] = useState<Row[]>([]),
    [service, setService] = useState(""),
    [path, setPath] = useState(""),
    [body, setBody] = useState(""),
    [version, setVersion] = useState(""),
    [binary, setBinary] = useState<File>();
  const host = h.id;
  useEffect(() => {
    request("/hosts/" + host + "/instances")
      .then(setItems)
      .catch(() => setItems([]));
  }, [h]);
  const file = async (op: string) => {
    const bytes = binary
      ? new Uint8Array(await binary.arrayBuffer())
      : new TextEncoder().encode(body);
    if (bytes.length > 262144) throw Error("文件上限为 256 KiB");
    const data = await task(
      host,
      op,
      service,
      op === "write"
        ? {
            path,
            version,
            body: btoa(
              Array.from(bytes, (x) => String.fromCharCode(x)).join(""),
            ),
          }
        : { path },
    );
    if (op === "read" && data.body != null) {
      setBody(
        new TextDecoder().decode(
          Uint8Array.from(atob(data.body), (c) => c.charCodeAt(0)),
        ),
      );
      setVersion(data.version);
      setBinary(undefined);
      return;
    }
    if (op === "write") setVersion(data.version);
    return data;
  };
  return (
    <>
      <div className="actions">
        {[
          ["monitor", "summary", "系统概况"],
          ["diagnose", "processes", "进程"],
          ["diagnose", "network", "网络"],
          ["discover", "discover", "发现服务"],
        ].map(
          ([p, k, label]) =>
            can(p) && (
              <Button
                key={k}
                variant="outline"
                onClick={() => run(() => task(host, k))}
              >
                {label}
              </Button>
            ),
        )}
        {can("admin") && (
          <>
            <Button
              variant="outline"
              onClick={() =>
                edit({
                  title: "调整主机权限",
                  path: "/hosts/" + host + "/policy",
                  method: "PUT",
                  values: { policy: h.policy },
                })
              }
            >
              调整权限
            </Button>
            <Button
              variant="destructive"
              onClick={() =>
                confirm("撤销主机凭据并断开连接？") &&
                run(() => request("/hosts/" + host + "/revoke", {}))
              }
            >
              撤销凭据
            </Button>
          </>
        )}
      </div>
      <p>本地上限　{h.caps.join(" / ") || "尚未注册"}</p>
      <p>已开启　{h.policy.join(" / ") || "无"}</p>
      <h2>服务清单</h2>
      <p>
        {Object.entries(h.engines)
          .map(([k, v]) => k + " · " + v)
          .join("　")}
      </p>
      {!items.length && (
        <p>尚无服务记录。可执行服务发现，检查本地可用的运行环境。</p>
      )}
      {items.map((i) => (
        <div className="line" key={i.id}>
          <b>{i.id}</b>
          <span>
            {i.info.runtime}　{i.info.status}　{i.adopted ? "已接管" : "只读"}
          </span>
          {can("adopt") && (
            <Button
              variant="outline"
              onClick={() =>
                run(async () => {
                  const p = "/instances/" + i.id;
                  const preview = await request(p + "/adoption-preview", {
                    host,
                  });
                  if (
                    confirm(
                      JSON.stringify(preview.instance, null, 2) +
                        "\n确认" +
                        (i.adopted ? "解除" : "接管") +
                        "此服务？",
                    )
                  )
                    return request(p + "/adoptions", {
                      host,
                      fingerprint: preview.fingerprint,
                      adopted: !i.adopted,
                    });
                })
              }
            >
              {i.adopted ? "解除管理" : "预览接管"}
            </Button>
          )}
          {i.adopted &&
            ["logs", "start", "stop", "restart"].map(
              (op) =>
                can(op === "logs" ? "logs" : "control") && (
                  <Button
                    key={op}
                    variant="ghost"
                    onClick={() => run(() => task(host, op, i.id))}
                  >
                    {op}
                  </Button>
                ),
            )}
        </div>
      ))}
      {(can("read") || can("write")) && (
        <>
          <h2>服务文件</h2>
          <div className="actions">
            <select
              aria-label="服务"
              onChange={(e) => {
                setService(e.target.value);
                setVersion("");
                setBody("");
              }}
            >
              <option value="">选择已接管服务</option>
              {items
                .filter((i) => i.adopted)
                .map((i) => (
                  <option key={i.id}>{i.id}</option>
                ))}
            </select>
            <input
              placeholder="文件名"
              value={path}
              onChange={(e) => {
                setPath(e.target.value);
                setVersion("");
                setBody("");
              }}
            />
            {can("read") && (
              <>
                <Button
                  disabled={!service}
                  onClick={() => run(() => file("list"))}
                >
                  目录
                </Button>
                <Button
                  disabled={!service || !path}
                  onClick={() => run(() => file("read"))}
                >
                  读取
                </Button>
                <Button
                  disabled={!version}
                  onClick={() =>
                    run(async () => {
                      const d = await task(host, "read", service, { path });
                      const a = document.createElement("a");
                      a.href = "data:application/octet-stream;base64," + d.body;
                      a.download = path;
                      a.click();
                    })
                  }
                >
                  下载
                </Button>
              </>
            )}
          </div>
          <textarea
            value={body}
            placeholder="读取文件后编辑，或输入新文件内容"
            onChange={(e) => setBody(e.target.value)}
          />
          {can("write") && (
            <div className="actions">
              <input
                type="file"
                onChange={(e) => setBinary(e.target.files?.[0])}
              />
              <Button
                disabled={!service || !path}
                onClick={() => run(() => file("write"))}
              >
                {binary ? "上传" : "保存"}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}
export function Monitor({ host }: { host: string }) {
  const [series, setSeries] = useState<Row[]>([]),
    [latest, setLatest] = useState<Row>(),
    [status, setStatus] = useState("连接中"),
    [range, setRange] = useState("live");
  useEffect(() => {
    let ws: WebSocket | undefined;
    let stop = false;
    setSeries([]);
    setLatest(undefined);
    if (range === "live") {
      request("/monitor-ticket", { host })
        .then(({ ticket }) => {
          if (stop) return;
          ws = new WebSocket(
            monitor.replace(/^http/, "ws") + "/live?ticket=" + ticket,
          );
          ws.onopen = () => setStatus("实时采集");
          ws.onmessage = (e) => {
            const sample = JSON.parse(e.data);
            setLatest(sample);
            setSeries((old) => [
              ...old.slice(-119),
              { at: sample.at, value: sample.samples[0].value },
            ]);
          };
          ws.onclose = () => {
            if (!stop) setStatus("连接中断，请刷新");
          };
        })
        .catch(() => setStatus("实时监控暂不可用"));
    } else
      request(
        "/metrics?host=" +
          host +
          "&step=" +
          (range === "1" ? "5m" : "1h") +
          "&from=" +
          (Math.floor(Date.now() / 1000) - Number(range) * 86400),
      )
        .then((rows) => {
          if (stop) return;
          const samples = rows.filter((r: Row) => r.source === "host");
          setSeries(
            samples.map((r: Row) => ({
              at: r.at || r.hour,
              value: r.data?.avg ?? r.total / r.n,
            })),
          );
          setStatus(
            "流量合计 " +
              samples.reduce(
                (a: number, x: Row) => a + (x.bytes ?? x.data.bytes),
                0,
              ) +
              " B",
          );
        })
        .catch(() => setStatus("历史暂不可用"));
    return () => {
      stop = true;
      ws?.close();
    };
  }, [host, range]);
  return (
    <>
      <div className="line">
        <b>CPU 使用率　{series.at(-1)?.value?.toFixed(1) ?? "—"}%</b>
        <span>{status}</span>
        <select
          aria-label="历史范围"
          value={range}
          onChange={(e) => setRange(e.target.value)}
        >
          <option value="live">实时</option>
          <option value="1">24 小时</option>
          <option value="31">31 天</option>
          <option value="45">45 天</option>
          <option value="365">一年</option>
        </select>
      </div>
      {series.length ? (
        <>
          <svg viewBox="0 0 600 120" className="w-full bg-teal-50">
            <polyline
              fill="none"
              stroke="#087e72"
              strokeWidth="2"
              points={series
                .map((r, i) =>
                  [
                    (i * 600) / Math.max(1, series.length - 1),
                    110 - r.value,
                  ].join(","),
                )
                .join(" ")}
            />
          </svg>
          <p>
            {time(series[0].at)} 至 {time(series.at(-1)!.at)}
          </p>
        </>
      ) : (
        <p>等待有效样本</p>
      )}
      {latest && <pre>{JSON.stringify(latest.samples, null, 2)}</pre>}
    </>
  );
}
