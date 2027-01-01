import * as React from "react";
import { cn } from "@/lib/utils";

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "flex w-full rounded bg-light-surface border border-light-outline px-3.5 py-2.5 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-subtle focus:outline-none focus:border-brand-indigo focus:ring-2 focus:ring-primary-border transition-colors duration-state-change",
      className
    )}
    {...props}
  />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      "flex min-h-[88px] w-full rounded bg-light-surface border border-light-outline px-3.5 py-2.5 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-subtle focus:outline-none focus:border-brand-indigo focus:ring-2 focus:ring-primary-border transition-colors duration-state-change",
      className
    )}
    {...props}
  />
));
Textarea.displayName = "Textarea";
