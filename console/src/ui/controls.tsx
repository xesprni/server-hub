import type { ComponentProps, ReactNode } from "react";
import * as Radix from "@radix-ui/react-dialog";
import { useRef } from "react";
import { twMerge } from "tailwind-merge";
import { cva } from "class-variance-authority";
export function Dialog({
  children,
  drawer = false,
  close,
  title,
}: {
  children: ReactNode;
  drawer?: boolean;
  close: () => void;
  title: string;
}) {
  const previous = useRef(document.activeElement);
  const panel = useRef<HTMLDivElement>(null);
  const dismissing = useRef(false);
  const dismiss = () => {
    const node = panel.current;
    if (!node || dismissing.current) return;
    dismissing.current = true;
    const overlay = node.previousElementSibling;
    const entering = node
      .getAnimations()
      .filter((a) => a.playState === "running");
    if (entering.length) {
      for (const a of entering) a.reverse();
      overlay?.getAnimations().forEach((a) => a.reverse());
    } else {
      node.dataset.leaving = "true";
      if (overlay instanceof HTMLElement) overlay.dataset.leaving = "true";
    }
    const anim = node.getAnimations();
    if (!anim.length) {
      close();
      return;
    }
    // Hidden or backgrounded windows may stop running the animation clock.
    const finish = () => {
      if (panel.current === node) close();
    };
    const watchdog = window.setTimeout(finish, drawer ? 400 : 280);
    Promise.allSettled(anim.map((a) => a.finished)).then(() => {
      clearTimeout(watchdog);
      finish();
    });
  };
  return (
    <Radix.Root
      open
      onOpenChange={(v) => {
        if (!v) dismiss();
      }}
    >
      <Radix.Portal>
        <Radix.Overlay data-slot="dialog-overlay" className="shade" />
        <Radix.Content
          data-slot="dialog-content"
          ref={panel}
          onClickCapture={(e) => {
            if ((e.target as Element).closest("[data-dismiss]")) {
              e.preventDefault();
              e.stopPropagation();
              dismiss();
            }
          }}
          className={drawer ? "hub-drawer" : "hub-dialog"}
          onCloseAutoFocus={(e) => {
            if (
              previous.current instanceof HTMLElement &&
              previous.current.isConnected
            ) {
              e.preventDefault();
              previous.current.focus({ preventScroll: true });
            }
          }}
          aria-describedby={undefined}
        >
          <Radix.Title className="sr-only">{title}</Radix.Title>
          {children}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      data-slot="input"
      className={twMerge(
        "min-w-0 rounded-md border-input focus-visible:ring-2 focus-visible:ring-teal-600 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
export function NativeSelect({
  className,
  ...props
}: ComponentProps<"select">) {
  return (
    <select
      data-slot="native-select"
      className={twMerge(
        "rounded-md border bg-background focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
export function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    <table
      data-slot="table"
      className={twMerge("w-full caption-bottom text-sm", className)}
      {...props}
    />
  );
}
const badge = cva(
  "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium",
  {
    variants: {
      variant: {
        default: "border-teal-200 bg-teal-50 text-teal-950",
        destructive: "border-red-200 bg-red-50 text-red-900",
      },
    },
  },
);
export function Badge({
  children,
  bad,
}: {
  children: ReactNode;
  bad?: boolean;
}) {
  return (
    <span
      data-slot="badge"
      className={badge({ variant: bad ? "destructive" : "default" })}
    >
      {children}
    </span>
  );
}
