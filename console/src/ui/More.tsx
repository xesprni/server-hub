import { useState, type ReactNode } from "react";
import { Ellipsis, X } from "lucide-react";
import { Dialog } from "./controls";
import { Button } from "./button";
import { phrase, txt } from "../locale";
export function More({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const [open, set] = useState(false);
  const label = txt("更多操作", "More actions") + " · " + title;
  return (
    <>
      <Button
        variant="ghost"
        className="btn-icon"
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        onClick={() => set(true)}
      >
        <Ellipsis />
      </Button>
      {open && (
        <Dialog close={() => set(false)} title={label}>
          <section className="dialog more-actions">
            <h2>
              {title}
              <Button
                data-dismiss
                className="btn-icon"
                variant="ghost"
                aria-label={phrase("关闭")}
              >
                <X />
              </Button>
            </h2>
            <div
              onClick={(e) => {
                if ((e.target as Element).closest("button,a")) set(false);
              }}
            >
              {children}
            </div>
          </section>
        </Dialog>
      )}
    </>
  );
}
