import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A consistent, friendly empty state used across dashboard panels, tables and
 * lists so every "no data yet" moment feels like part of the same product.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-gutter-sm py-10 px-gutter-lg text-center",
        className
      )}
    >
      {Icon && (
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-light-surface-subtle text-light-on-surface-subtle">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
      )}
      <h3 className="font-title text-title-md text-light-on-surface">{title}</h3>
      {description && (
        <p className="max-w-md font-body text-body-sm text-light-on-surface-muted text-pretty">
          {description}
        </p>
      )}
      {action && <div className="pt-gutter-xs">{action}</div>}
    </div>
  );
}
