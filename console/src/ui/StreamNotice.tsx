import { useState, useEffect } from "react";
import { WifiOff, X } from "lucide-react";
import type { useSocket } from "../monitor/useSocket";
import { txt } from "../locale";
export function StreamNotice({ feed }: { feed: ReturnType<typeof useSocket> }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!feed.next) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [feed.next]);
  if (feed.phase === "paused")
    return (
      <div className="system-banner warn" role="alert">
        {txt(
          "自动重连已暂停，请检查网络。",
          "Automatic retries paused. Check your connection.",
        )}
        <button className="btn btn-secondary" onClick={feed.reconnect}>
          {txt("重新连接", "Reconnect")}
        </button>
      </div>
    );
  if (feed.phase === "retry")
    return (
      <div className="system-banner warn" role="status">
        <span className="system-banner-main">
          <WifiOff />
          {txt(
            "实时流已断开，自动重试",
            "Stream disconnected. Retrying in",
          )}{" "}
          {Math.max(0, Math.ceil((feed.next - now) / 1000))} s
        </span>
        <button className="btn btn-secondary btn-sm" onClick={feed.reconnect}>
          {txt("立即重连", "Reconnect")}
        </button>
      </div>
    );
  if (feed.recovered)
    return (
      <div className="toast-stack">
        <button className="toast ok" onClick={feed.dismiss}>
          <span className="toast-dot" />
          {txt("实时连接已恢复", "Reconnected")}
          <X size={14} />
        </button>
      </div>
    );
  return null;
}
