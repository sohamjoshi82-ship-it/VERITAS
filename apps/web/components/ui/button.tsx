import * as React from "react";
import { cn } from "@/lib/utils";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "secondary" | "outline" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "md", ...props }, ref) => {
    const variants = {
      default:
        "bg-light-primary text-light-on-primary shadow-sm hover:bg-brand-indigo",
      secondary:
        "bg-light-surface border border-light-outline text-light-on-surface hover:bg-light-surface-subtle",
      outline:
        "bg-transparent border border-light-outline text-light-on-surface hover:bg-light-surface-subtle",
      ghost:
        "bg-transparent text-light-on-surface-muted hover:bg-light-surface-subtle hover:text-light-on-surface",
      danger: "bg-light-error text-light-on-error shadow-sm hover:bg-brand-coral",
    };
    const sizes = {
      sm: "h-8 px-3 text-label-md gap-1.5",
      md: "h-9 px-4 text-label-md gap-1.5",
      lg: "h-10 px-gutter-lg text-label-lg gap-gutter-sm",
    };
    return (
      <button
        ref={ref}
        className={cn(
          "inline-flex items-center justify-center rounded font-label font-semibold transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-indigo focus-visible:ring-offset-2",
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";
