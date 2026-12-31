import { phrase } from "../locale";
import { useState } from "react";
import { Dialog } from "./controls";
import { Button } from "./button";
type Prompt = { message: string; resolve: (ok: boolean) => void };
export function useConfirmation() {
  const [pending, open] = useState<Prompt>();
  function close(ok: boolean) {
    pending?.resolve(ok);
    open(undefined);
  }
  function ask(message: string) {
    return new Promise<boolean>((resolve) => open({ message, resolve }));
  }
  const dialog = pending && (
    <Dialog title={phrase("确认操作")} close={() => close(false)}>
      <section className="dialog">
        <h2>{phrase("确认操作")}</h2>
        <p className="whitespace-pre-wrap break-words">{pending.message}</p>
        <div className="actions justify-end">
          <Button variant="outline" onClick={() => close(false)}>
            {phrase("取消")}
          </Button>
          <Button variant="destructive" onClick={() => close(true)}>
            {phrase("确认执行")}
          </Button>
        </div>
      </section>
    </Dialog>
  );
  return { ask, dialog };
}
