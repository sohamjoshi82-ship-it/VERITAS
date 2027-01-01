import React from "react";
import Link from "next/link";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="flex flex-col items-center justify-center gap-gutter-md py-24 text-center">
      <span className="w-12 h-12 rounded-full bg-primary-tint text-light-primary flex items-center justify-center">
        <Compass className="w-6 h-6" aria-hidden="true" />
      </span>
      <h1 className="font-headline text-headline-lg text-light-on-surface">Page not found</h1>
      <p className="font-body text-body-md text-light-on-surface-muted max-w-md">
        The page you’re looking for doesn’t exist or you don’t have access to it.
      </p>
      <Link href="/">
        <Button>Back to dashboard</Button>
      </Link>
    </div>
  );
}
