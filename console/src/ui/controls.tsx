import { ChevronDown } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRef, useLayoutEffect } from "react";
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
  const layer = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = layer.current!,
      trigger = previous.current;
    el.showModal();
    panel.current
      ?.querySelector<HTMLElement>(".inspector .chart-stage")
      ?.focus({ preventScroll: true });
    return () => {
      el.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <dialog
      ref={layer}
      aria-label={title}
      className="hub-layer"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      <div data-slot="dialog-overlay" className="shade" onClick={dismiss} />
      <div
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
      >
        {children}
      </div>
    </dialog>,
    document.body,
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
    <span className="select-wrap">
      <select
        data-slot="native-select"
        className={twMerge("select", className)}
        {...props}
      />
      <ChevronDown aria-hidden="true" />
    </span>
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
