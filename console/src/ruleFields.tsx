import { NativeSelect } from "./ui/controls";
import { txt, phrase } from "./locale";
import { useState } from "react";
import { lineName, targetName } from "./telemetry";
import type { Row } from "./models";

export function timeInput(v: unknown) {
  if (!Number(v)) return "";
  const t = new Date(Number(v) * 1000);
  return new Date(t.getTime() - t.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}
const channels = {
  inbox: phrase("站内"),
  smtp: phrase("邮件"),
  webhook: "Webhook",
  telegram: "Telegram",
};
export function RuleFields({ rules: r }: { rules: Row }) {
  const targets = (r.targets || {}) as Record<string, Row>;
  const [probes, set] = useState(((r.probes || []) as string[]).join(", "));
  const [mute, muteTo] = useState(timeInput(r.muteUntil));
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
    ["idle", phrase("常规采集间隔（秒）"), 60, 2, 3600],
    ["fast", phrase("实时采集间隔（秒）"), 2, 1, 60],
    ["offline", phrase("离线判定（秒）"), 180, 5, 86400],
    ["failures", phrase("连续异常次数"), 3, 1, 100],
  ] as const;
  return (
    <>
      <div className="form-grid">
        <h3 className="rule-heading">
          {txt("采集与判定策略", "Sampling and evaluation")}
        </h3>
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
        <h3 className="rule-heading">
          {txt("本机线路目标", "Local probe targets")}
        </h3>
        <div className="chip-group whole">
          {["ct", "cu", "cm", "bgp"].map((k) => {
            const list = probes.split(/[,， ]+/).filter(Boolean),
              on = list.includes(k);
            return (
              <button
                type="button"
                key={k}
                className={"chip-toggle " + (on ? "is-active" : "")}
                aria-pressed={on}
                onClick={() =>
                  set(
                    (on ? list.filter((s) => s !== k) : [...list, k]).join(
                      ", ",
                    ),
                  )
                }
              >
                {lineName(k)}
              </button>
            );
          })}
        </div>
        <label className="whole">
          {phrase("本机已授权的线路目标名（逗号分隔）")}
          <input
            name="probes"
            value={probes}
            onChange={(e) => set(e.target.value)}
            placeholder="ct, cu, cm, bgp"
          />
        </label>
        <h3 className="rule-heading">
          {txt("通知渠道与静默", "Delivery and muting")}
        </h3>
        <label>
          {phrase("通知级别")}
          <NativeSelect
            name="priority"
            defaultValue={String(r.priority ?? "warning")}
          >
            {Object.entries({
              info: phrase("提示"),
              warning: phrase("警告"),
              high: phrase("高"),
              critical: phrase("严重"),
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
          </NativeSelect>
        </label>
        <label>
          {phrase("接收人别名")}
          <input
            name="recipient"
            required
            defaultValue={String(r.recipient ?? "default")}
          />
        </label>
        <label className="whole">
          {phrase("静默至（本地日期与时间）")}
          <input
            name="muteUntil"
            type="datetime-local"
            step="1"
            value={mute}
            onChange={(e) => muteTo(e.target.value)}
          />
        </label>
      </div>
      <div className="chip-group mt-2">
        {[1, 4, 24, 0].map((hours) => (
          <button
            className="chip-toggle"
            type="button"
            key={hours}
            onClick={() =>
              muteTo(
                hours
                  ? timeInput(Math.floor(Date.now() / 1000) + hours * 3600)
                  : "",
              )
            }
          >
            {hours ? "+" + hours + "h" : txt("清除静默", "Unmute")}
          </button>
        ))}
      </div>
      <fieldset className="checks">
        <legend>{phrase("通知渠道")}</legend>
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
          {phrase("恢复通知")}
        </label>
      </fieldset>
      <label>
        {phrase("默认上限（留空仅判定失败）")}
        <input
          name="max"
          type="number"
          step="any"
          defaultValue={r.max as number}
        />
      </label>
      <fieldset className="targets">
        <legend>{phrase("目标上限与连续次数")}</legend>
        <small>
          {phrase(
            "留空继承默认值。勾选要独立采样的资源，线路由上方目标列表启用。",
          )}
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
                aria-label={label + phrase("上限")}
                type="number"
                step="any"
                defaultValue={t.max as number}
                placeholder={phrase("上限")}
              />
              <input
                name={"failures." + k}
                aria-label={label + phrase("连续次数")}
                type="number"
                min="1"
                max="100"
                defaultValue={t.failures as number}
                placeholder={phrase("次数")}
              />
            </div>
          );
        })}
      </fieldset>
    </>
  );
}
