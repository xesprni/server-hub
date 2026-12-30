import type { ComponentProps, ReactNode } from "react";
import * as Radix from "@radix-ui/react-dialog";
import { twMerge } from "tailwind-merge";
import { cva } from "class-variance-authority";
export function Dialog({
  children,
  close,
  title,
}: {
  children: ReactNode;
  close: () => void;
  title: string;
}) {
  return (
    <Radix.Root
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Radix.Portal>
        <Radix.Overlay data-slot="dialog-overlay" className="shade" />
        <Radix.Content
          data-slot="dialog-content"
          className="fixed left-1/2 top-1/2 z-10 max-w-[94vw] -translate-x-1/2 -translate-y-1/2 rounded-xl shadow-lg"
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
