import { useState } from "react";
import { monitoring } from "../api";
import { phrase } from "../../locale";
import type { Form } from "../../forms-model";

export function useSettings(host: string, edit: (form: Form) => void) {
  const [busy, wait] = useState(false),
    [error, fail] = useState(false);
  async function open() {
    wait(true);
    fail(false);
    try {
      const usage = await monitoring.capacity(host);
      const settings = usage.settings as
        { window?: number; retention?: number } | undefined;
      edit({
        title: phrase("调整汇总与保留周期"),
        path: "/monitor-settings",
        method: "PUT",
        values: {
          window: settings?.window ?? usage.window ?? null,
          retention: settings?.retention ?? null,
        },
      });
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  return { busy, error, open };
}
