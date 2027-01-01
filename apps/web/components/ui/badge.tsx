import * as React from "react";
import { cn } from "@/lib/utils";

export function Badge({
  className,
  variant = "neutral",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  variant?: "neutral" | "blue" | "violet" | "success" | "warning" | "danger";
}) {
  const styles = {
    neutral: "bg-light-surface-subtle text-light-on-surface-muted",
    blue: "bg-light-secondary-container text-light-on-secondary-container",
    violet: "bg-light-primary-container text-light-on-primary-container",
    success: "bg-light-tertiary-container text-light-on-tertiary-container",
    warning: "bg-light-warning-container text-light-on-warning-container",
    danger: "bg-light-error-container text-light-on-error-container",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-label text-label-sm whitespace-nowrap",
        styles[variant],
        className
      )}
      {...props}
    />
  );
}
