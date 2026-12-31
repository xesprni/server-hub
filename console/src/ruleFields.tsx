import { useState } from "react";
import { cycles, lineName, targetName, type Asset } from "./telemetry";
import type { Row } from "./models";

export function timeInput(v: unknown) {
  if (!Number(v)) return "";
  const t = new Date(Number(v) * 1000);
  return new Date(t.getTime() - t.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}
export function AssetFields({ asset: a }: { asset?: Asset }) {
  const [region, set] = useState(a?.region ?? "");
  return (
    <div className="form-grid">
      <label>
        地区或城市
        <input
          name="region"
          value={region}
          maxLength={40}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <label>
        标签（逗号分隔）
        <input name="tags" defaultValue={a?.tags.join(", ")} />
      </label>
      <label>
        纬度（南纬为负）
        <input
          name="lat"
          type="number"
          min="-90"
          max="90"
          step="any"
          disabled={!region}
          required={!!region}
          defaultValue={a?.lat ?? ""}
        />
      </label>
      <label>
        经度（西经为负）
        <input
          name="lon"
          type="number"
          min="-180"
          max="180"
          step="any"
          disabled={!region}
          required={!!region}
          defaultValue={a?.lon ?? ""}
        />
      </label>
      <label>
        价格
        <input
          name="price"
          type="number"
          min="0"
          max="10000000000"
          step="any"
          defaultValue={a?.price ?? 0}
        />
      </label>
      <label>
        币种
        <select name="currency" defaultValue={a?.currency}>
          {["USD", "CNY", "HKD", "EUR", "JPY", "GBP", "TWD"].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <label>
        续费周期
        <select name="cycle" defaultValue={a?.cycle}>
          {Object.entries(cycles).map(([k, n]) => (
            <option key={k} value={k}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <label>
        提前提醒天数
        <input
          name="lead"
          type="number"
          min="0"
          max="365"
          defaultValue={a?.lead ?? 7}
          required
        />
      </label>
      <label className="whole">
        到期时间（本地时间，留空不提醒）
        <input
          name="expires"
          type="datetime-local"
          step="1"
          defaultValue={timeInput(a?.expires)}
        />
      </label>
    </div>
  );
}
const channels = {
  inbox: "站内",
  smtp: "邮件",
  webhook: "Webhook",
  telegram: "Telegram",
};
export function RuleFields({ rules: r }: { rules: Row }) {
  const targets = (r.targets || {}) as Record<string, Row>;
  const [probes, set] = useState(((r.probes || []) as string[]).join(", "));
  const names = [
    ...new Set([
      "host",
      ...[
        "memory",
        "disk",
        "gpu",
        "rx",
        "tx",
        "load",
        "processes",
        "connections",
      ].map((k) => "resource-" + k),
      ...probes.split(/[,， ]+/).filter(Boolean),
      ...Object.keys(targets),
    ]),
  ];
  const shape = [
    ["idle", "常规采集间隔（秒）", 60, 2, 3600],
    ["fast", "实时采集间隔（秒）", 2, 1, 60],
    ["offline", "离线判定（秒）", 180, 5, 86400],
    ["failures", "连续异常次数", 3, 1, 100],
  ] as const;
  return (
    <>
      <div className="form-grid">
        {shape.map(([k, title, v, min, max]) => (
          <label key={k}>
            {title}
            <input
              required
              type="number"
              min={min}
              max={max}
              name={k}
              defaultValue={Number(r[k] ?? v)}
            />
          </label>
        ))}
        <label className="whole">
          本机已授权的线路目标名（逗号分隔）
          <input
            name="probes"
            value={probes}
            onChange={(e) => set(e.target.value)}
            placeholder="ct, cu, cm, bgp"
          />
        </label>
        <label>
          通知级别
          <select
            name="priority"
            defaultValue={String(r.priority ?? "warning")}
          >
            {Object.entries({
              info: "提示",
              warning: "警告",
              high: "高",
              critical: "严重",
              ...(!["info", "warning", "high", "critical"].includes(
                String(r.priority),
              ) && r.priority
                ? { [String(r.priority)]: String(r.priority) }
                : {}),
            }).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          接收人别名
          <input
            name="recipient"
            required
            defaultValue={String(r.recipient ?? "default")}
          />
        </label>
        <label className="whole">
          静默至（本地日期与时间）
          <input
            name="muteUntil"
            type="datetime-local"
            step="1"
            defaultValue={timeInput(r.muteUntil)}
          />
        </label>
      </div>
      <fieldset className="checks">
        <legend>通知渠道</legend>
        {Object.entries(channels).map(([k, name]) => (
          <label key={k}>
            <input
              type="checkbox"
              name="channels"
              value={k}
              defaultChecked={((r.channels ?? ["inbox"]) as string[]).includes(
                k,
              )}
            />
            {name}
          </label>
        ))}
        <label>
          <input
            type="checkbox"
            name="recovery"
            defaultChecked={r.recovery !== false}
          />
          恢复通知
        </label>
      </fieldset>
      <label>
        默认上限（留空仅判定失败）
        <input
          name="max"
          type="number"
          step="any"
          defaultValue={r.max as number}
        />
      </label>
      <fieldset className="targets">
        <legend>目标上限与连续次数</legend>
        <small>
          留空继承默认值。勾选要独立采样的资源，线路由上方目标列表启用。
        </small>
        {names.map((k) => {
          const t = targets[k] || {},
            resource = k.startsWith("resource-"),
            id = k.slice(9),
            label = resource || k === "host" ? targetName(k) : lineName(k);
          const unit = [
            "host",
            "resource-memory",
            "resource-disk",
            "resource-gpu",
          ].includes(k)
            ? "%"
            : ["resource-rx", "resource-tx"].includes(k)
              ? "B/s"
              : resource ||
                  k === "offline" ||
                  k === "renewal" ||
                  k.startsWith("svc-")
                ? ""
                : "ms";
          return (
            <div className="threshold" key={k}>
              <label>
                {resource && (
                  <input
                    type="checkbox"
                    name="resources"
                    value={id}
                    defaultChecked={((r.resources ?? []) as string[]).includes(
                      id,
                    )}
                  />
                )}
                {label} {unit}
              </label>
              <input
                name={"max." + k}
                aria-label={label + "上限"}
                type="number"
                step="any"
                defaultValue={t.max as number}
                placeholder="上限"
              />
              <input
                name={"failures." + k}
                aria-label={label + "连续次数"}
                type="number"
                min="1"
                max="100"
                defaultValue={t.failures as number}
                placeholder="次数"
              />
            </div>
          );
        })}
      </fieldset>
    </>
  );
}
