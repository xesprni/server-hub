import { useEffect, useRef, useState } from "react";
import { monitoring } from "../api";
import { phrase, txt } from "../../locale";
import type { Form } from "../../forms-model";
import type { Snapshot } from "../../telemetry";

// /usage requires a synchronized identity even for global settings. Prefer
// hosts with samples, and bound the work if the monitor itself is down.
async function settings(hosts: Snapshot[], signal: AbortSignal) {
  const reporting = hosts.filter((h) => h.at);
  const candidates = reporting.length ? reporting : hosts;
  for (const host of candidates.slice(0, 3)) {
    signal.throwIfAborted();
    try {
      const usage = await monitoring.capacity(host.id, signal);
      const current = usage.settings as
        { window?: number; retention?: number } | undefined;
      return {
        window: current?.window ?? usage.window ?? null,
        retention: current?.retention ?? null,
      };
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 401 || status === 403) throw e;
      if (!status || status === 429) break;
    }
  }
  // Unknown values stay visibly empty and required. Never submit guessed
  // defaults that could shorten retention and delete historical readings.
  return { window: null, retention: null };
}

export function useSettings(hosts: Snapshot[], edit: (form: Form) => void) {
  const [busy, wait] = useState(false),
    [error, fail] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function open() {
    if (busy) return;
    const c = new AbortController();
    controller.current = c;
    wait(true);
    fail(false);
    try {
      const values = await settings(hosts, c.signal);
      if (!c.signal.aborted)
        edit({
          title: phrase("调整汇总与保留周期"),
          path: "/monitor-settings",
          method: "PUT",
          values,
          notice: Object.values(values).includes(null)
            ? txt(
                "当前设置尚未完整同步。请核对后填写空白项，保存将替换全局设置。",
                "Some settings are unavailable. Verify the missing values before replacing global settings.",
              )
            : undefined,
        });
    } catch {
      if (!c.signal.aborted) fail(true);
    } finally {
      if (!c.signal.aborted) wait(false);
    }
  }
  return { busy, error, open };
}
