"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Code2, FileCheck2, MessageSquareCode, TerminalSquare, History } from "lucide-react";
import { cn } from "@/lib/utils";

export function SubmissionNav({ submissionId }: { submissionId: string }) {
  const pathname = usePathname();
  const tabs = [
    { href: `/submissions/${submissionId}/analysis`, label: "1. Code Analysis", icon: Code2 },
    { href: `/submissions/${submissionId}/viva`, label: "2. AI Viva", icon: MessageSquareCode },
    { href: `/submissions/${submissionId}/practical`, label: "3. Practical Verification", icon: TerminalSquare },
    { href: `/submissions/${submissionId}/evidence`, label: "4. Evidence Report", icon: FileCheck2 },
    { href: `/submissions/${submissionId}/timeline`, label: "5. Timeline", icon: History },
  ];

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-light-outline-subtle pb-3 mb-6">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={cn(
              "inline-flex items-center gap-2 rounded px-3 py-1.5 font-label text-label-md transition-colors duration-state-change",
              active
                ? "bg-primary-tint text-light-primary"
                : "text-light-on-surface-muted hover:bg-light-surface-subtle hover:text-light-on-surface"
            )}
          >
            <Icon className="h-4 w-4" />
            <span>{tab.label}</span>
          </Link>
        );
      })}
    </div>
  );
}
