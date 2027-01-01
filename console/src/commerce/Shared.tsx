import { Dialog } from "../ui/controls";
import { Button } from "../ui/button";
import { txt } from "../locale";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import "./commerce.css";
export function Drawer({
  close,
  title,
  children,
}: {
  close: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <Dialog drawer title={title} close={close}>
      <section className="dialog commerce-body">
        <header className="line">
          <h2>{title}</h2>
          <Button
            variant="ghost"
            data-dismiss
            aria-label={txt("关闭", "Close")}
          >
            <X />
          </Button>
        </header>
        {children}
      </section>
    </Dialog>
  );
}
export function Save({
  label,
  busy,
  error,
  danger = false,
  disabled = false,
}: {
  label: string;
  busy: boolean;
  error: string;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <>
      <label>
        {txt("操作原因", "Reason")}
        <input name="reason" required maxLength={150} />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <Button
          type="submit"
          variant={danger ? "destructive" : "default"}
          disabled={busy || disabled}
        >
          {label}
        </Button>
        <Button data-dismiss variant="outline" type="button">
          {txt("取消", "Cancel")}
        </Button>
      </div>
    </>
  );
}
export function Status({ error }: { error: string }) {
  return (
    <p role={error ? "alert" : "status"}>
      {error || txt("正在加载…", "Loading…")}
    </p>
  );
}
