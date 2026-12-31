import type { Snapshot } from "../../telemetry";
import { SlidersHorizontal } from "lucide-react";
import { phrase, txt } from "../../locale";
import type { Form } from "../../forms-model";
import { useSettings } from "./useSettings";
import { Button } from "../../ui/button";
export function Settings({
  hosts,
  edit,
}: {
  hosts: Snapshot[];
  edit: (form: Form) => void;
}) {
  const { busy, error, open } = useSettings(hosts, edit);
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
