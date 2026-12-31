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
