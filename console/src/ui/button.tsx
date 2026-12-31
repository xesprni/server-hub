import { Slot } from "@radix-ui/react-slot";
import type { ComponentProps } from "react";
const variants = {
  default: "btn-primary",
  outline: "btn-secondary",
  ghost: "btn-ghost",
  destructive: "btn-danger",
};
export function Button({
  asChild = false,
  variant = "default",
  className = "",
  ...props
}: ComponentProps<"button"> & {
  asChild?: boolean;
  variant?: keyof typeof variants;
}) {
  const Element = asChild ? Slot : "button";
  return (
    <Element
      data-slot="button"
      className={"btn " + variants[variant] + " " + className}
      {...props}
    />
  );
}
/** Measure both captions in the same grid cell without exposing the inactive one. */
export function ButtonLabel({
  active,
  idle,
  alternate,
}: {
  active: boolean;
  idle: string;
  alternate: string;
}) {
  return (
    <span className="btn-label">
      <span>{active ? alternate : idle}</span>
      <span aria-hidden="true">{active ? idle : alternate}</span>
    </span>
  );
}
