import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Lightweight loading placeholder. Uses Tailwind's `animate-pulse`, which is
 * automatically neutralised by the global `prefers-reduced-motion` stylesheet,
 * so skeleton loaders never animate for users who opt out of motion.
 */
export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded bg-light-surface-subtle", className)}
      {...props}
    />
  );
}

export function SkeletonText({
  lines = 3,
  className,
}: {
  lines?: number;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton
          key={i}
          className={cn("h-3", i === lines - 1 ? "w-2/3" : "w-full")}
        />
      ))}
    </div>
  );
}

/** A full-width skeleton card matching the rounded premium card surface. */
export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "rounded-md border border-light-outline-subtle bg-light-surface p-gutter-lg shadow-sm flex flex-col gap-gutter-md",
        className
      )}
    >
      <div className="flex items-center justify-between">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-5 w-16 rounded-full" />
      </div>
      <Skeleton className="h-5 w-3/5" />
      <SkeletonText lines={2} />
      <Skeleton className="h-2 w-full rounded-full" />
    </div>
  );
}

/** A KPI / metric tile skeleton. */
export function SkeletonMetric({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "rounded-md border border-light-outline-subtle bg-light-surface p-gutter-lg shadow-sm flex flex-col gap-3",
        className
      )}
    >
      <div className="flex items-center justify-between">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-4 w-4 rounded" />
      </div>
      <Skeleton className="h-7 w-16" />
      <Skeleton className="h-3 w-32" />
    </div>
  );
}
