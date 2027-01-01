"use client";

import React from "react";
import Link from "next/link";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // The raw error is only logged for operators — never rendered to the user.
  React.useEffect(() => {
    console.error("Route error:", error);
  }, [error]);

  return (
    <div className="flex flex-col items-center justify-center gap-gutter-md py-24 text-center">
      <span className="w-12 h-12 rounded-full bg-light-error-container text-light-on-error-container flex items-center justify-center">
        <AlertCircle className="w-6 h-6" aria-hidden="true" />
      </span>
      <h1 className="font-headline text-headline-lg text-light-on-surface">Something went wrong</h1>
      <p className="font-body text-body-md text-light-on-surface-muted max-w-md">
        This page hit an unexpected error. Try again — if it keeps happening, check the system
        status page for dependency health.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button onClick={() => reset()}>
          <RefreshCw className="h-4 w-4" />
          Try again
        </Button>
        <Link href="/status">
          <Button variant="outline">System status</Button>
        </Link>
      </div>
    </div>
  );
}
