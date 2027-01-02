import { useState, useEffect } from "react";
import { Eye, EyeOff, Copy, QrCode, FileCode2, Activity } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Button as B } from "../ui/button";
import { type Subscription, read, change } from "./data";
import { Sheet, useAction } from "./Common";
type Result = {
  status: number;
  format: string;
  elapsed_ms: number;
  bytes: number;
  node_count: number;
  rule_count: number;
  preview?: string;
};
export function Delivery({ s }: { s: Subscription }) {
  const [routing, mode] = useState(!!s.routing_plan_id),
    [client, format] = useState("clashmeta");
  const route = routing && !!s.routing_plan_id;
  const fmt = route
    ? s.routing_plan_summary?.client === "mihomo"
      ? "yaml"
      : "conf"
    : client;
  const key = (route ? "routing" : "nodes_only") + "&format=" + fmt;
  return (
    <section className="nx-card">
      <div className="nx-row">
        <h2>订阅链接与诊断</h2>
        <div className="nx-flow">
          <B
            variant="outline"
            aria-pressed={route}
            disabled={!s.routing_plan_id}
            onClick={() => mode(true)}
          >
            含智能分流
          </B>
          <B
            variant="outline"
            aria-pressed={!route}
            onClick={() => mode(false)}
          >
            仅节点
          </B>
          <select
            aria-label="客户端格式"
            value={fmt}
            disabled={route}
            onChange={(e) => format(e.target.value)}
          >
            {route ? (
              <option value={fmt}>
                {fmt === "yaml" ? "Mihomo YAML" : "Shadowrocket CONF"}
              </option>
            ) : (
              <>
                <option value="clashmeta">Mihomo</option>
                <option value="shadowrocket">Shadowrocket</option>
                <option value="singbox">sing-box</option>
                <option value="surge">Surge</option>
                <option value="general">Base64</option>
              </>
            )}
          </select>
        </div>
      </div>
      <Controls
        key={key}
        id={s.id}
        mode={route ? "routing" : "nodes_only"}
        fmt={fmt}
      />
    </section>
  );
}
function Controls({
  id,
  mode,
  fmt,
}: {
  id: number;
  mode: string;
  fmt: string;
}) {
  const [plain, reveal] = useState(""),
    [qr, draw] = useState(""),
    [result, set] = useState<Result>(),
    [preview, show] = useState(""),
    [status, note] = useState("");
  const { busy, run, error } = useAction();
  const path = "subscriptions/" + id + "/",
    query = "?mode=" + mode + "&format=" + fmt;
  useEffect(() => {
    if (!plain && !qr) return;
    const clear = () => {
      reveal("");
      draw("");
    };
    const timer = setTimeout(clear, 30000);
    document.addEventListener("visibilitychange", clear);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", clear);
    };
  }, [plain, qr]);
  const get = async () => {
    const r = await read<{ link: string }>(
      path + "delivery" + query + "&reveal=true",
    );
    if (!r.link) throw Error("无法签发链接");
    return r.link;
  };
  return (
    <>
      <div className="nx-row nx-bin">
        <code className="nx-grow">
          {plain || "••••••••••••••••••••••••••••"}
        </code>
        <div className="nx-flow">
          <B
            disabled={busy}
            variant="ghost"
            onClick={() => run(async () => reveal(plain ? "" : await get()))}
          >
            {plain ? <EyeOff /> : <Eye />}
            {plain ? "隐藏" : "显示 30 秒"}
          </B>
          <B
            disabled={busy}
            variant="outline"
            onClick={() =>
              run(async () => {
                await navigator.clipboard.writeText(await get());
                note("链接已复制");
              })
            }
          >
            <Copy />
            复制链接
          </B>
          <B
            disabled={busy}
            variant="outline"
            onClick={() => run(async () => draw(await get()))}
          >
            <QrCode />
            二维码
          </B>
        </div>
      </div>
      <div className="nx-flow">
        <B
          disabled={busy}
          onClick={() =>
            run(async () => {
              set(undefined);
              set(
                await change<Result>(path + "test-delivery", {
                  mode,
                  format: fmt,
                }),
              );
            })
          }
        >
          <Activity />
          测试返回
        </B>
        <B
          disabled={busy}
          variant="outline"
          onClick={() =>
            run(async () => {
              const r = await read<Result>(path + "preview-config" + query);
              set(r);
              if (r.preview) show(r.preview);
            })
          }
        >
          <FileCode2 />
          脱敏配置预览
        </B>
        {result && (
          <span
            role="status"
            className={result.status === 200 ? "is-ok" : "is-warn"}
          >
            HTTP {result.status} · {result.elapsed_ms} ms{" "}
            {result.status === 200
              ? "· " +
                result.format +
                " · " +
                result.node_count +
                " 个节点 · " +
                result.rule_count +
                " 条规则"
              : "· 请检查节点就绪、有效期及上游状态"}
          </span>
        )}
        <small>{status}</small>
      </div>
      {error}
      {qr && (
        <Sheet title="本机二维码" close={() => draw("")} modal>
          <div className="nx-qr">
            <QRCodeSVG value={qr} size={240} marginSize={4} />
          </div>
          <small>包含访问凭据，请勿转发。30 秒后自动关闭。</small>
        </Sheet>
      )}
      {preview && (
        <Sheet title="脱敏配置预览" close={() => show("")} wide>
          <pre>{preview}</pre>
        </Sheet>
      )}
    </>
  );
}
