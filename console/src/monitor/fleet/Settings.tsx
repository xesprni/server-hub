import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { phrase, txt } from "../../locale";
import type { Form } from "../../forms-model";
import { monitoring } from "../api";
import { Button } from "../../ui/button";
export function Settings({
  host,
  edit,
}: {
  host: string;
  edit: (form: Form) => void;
}) {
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
          window: settings?.window ?? Number(usage.window ?? 300),
          retention: settings?.retention ?? 30,
        },
      });
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <Button variant="outline" disabled={busy} onClick={open}>
        <SlidersHorizontal />
        {phrase("汇总与保留周期")}
      </Button>
      {error && (
        <span role="alert">
          {txt(
            "未能读取当前设置，请重试。",
            "Could not read current settings. Try again.",
          )}
        </span>
      )}
    </>
  );
}
