"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  Cpu,
  FileCheck2,
  HelpCircle,
  MessageSquare,
  MessageSquareCode,
  Play,
  ShieldAlert,
  ShieldCheck,
  TerminalSquare,
  Upload,
} from "lucide-react";
import { api } from "@/lib/api";
import type { SubmissionTimeline, TimelineEvent } from "@/lib/types";
import { SubmissionNav } from "@/components/submission-nav";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** Icon per lifecycle event, keyed by the backend event_type. */
const EVENT_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  submission: Upload,
  analysis: Cpu,
  viva_started: MessageSquareCode,
  viva_answer: MessageSquare,
  viva_followup: HelpCircle,
  practical_generated: TerminalSquare,
  practical_run: Play,
  evidence_generated: FileCheck2,
  evidence_reviewed: ShieldCheck,
  proctoring: ShieldAlert,
};

/** Status-to-badge-variant mapping keeps the timeline readable at a glance. */
function statusVariant(status?: string | null) {
  switch (status) {
    case "completed":
    case "understood":
    case "passed":
    case "supported":
    case "approved":
      return "success" as const;
    case "needs follow-up":
    case "needs_followup":
    case "flagged":
    case "partial":
    case "timeout":
      return "warning" as const;
    case "syntax_error":
    case "failed":
    case "error":
    case "infrastructure_error":
    case "suspended":
    case "in_progress":
      return "neutral" as const;
    default:
      return "neutral" as const;
  }
}

export default function SubmissionTimelinePage() {
  const params = useParams<{ id: string }>();
  const submissionId = params.id;

  const [timeline, setTimeline] = useState<SubmissionTimeline | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await api.getTimeline(submissionId);
        if (active) setTimeline(data);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load the timeline.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [submissionId]);

  if (loading && !timeline) {
    return (
      <div className="font-body text-body-sm text-light-on-surface-subtle">
        Loading verification timeline...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SubmissionNav submissionId={submissionId} />

      <div>
        <h1 className="font-headline text-headline-lg text-light-on-surface">
          Verification Timeline
        </h1>
        <p className="font-body text-body-md text-light-on-surface-subtle mt-1">
          {timeline?.assessment_title} &bull; {timeline?.student_identifier}
        </p>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>Evidence Trail</CardTitle>
          <CardDescription>
            Every recorded verification step, in order, reconstructed from stored
            evidence. Nothing here is estimated.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!timeline || timeline.events.length === 0 ? (
            <p className="font-body text-body-sm text-light-on-surface-subtle">
              No events recorded yet.
            </p>
          ) : (
            <ol className="relative space-y-4 border-l border-light-outline pl-6">
              {timeline.events.map((event: TimelineEvent, idx) => {
                const Icon = EVENT_ICON[event.event_type] ?? FileCheck2;
                return (
                  <li key={idx} className="relative">
                    <span className="absolute -left-[31px] flex h-6 w-6 items-center justify-center rounded-full border border-light-outline bg-light-surface">
                      <Icon className="h-3.5 w-3.5 text-light-primary" />
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-title text-title-md text-light-on-surface">
                        {event.label}
                      </span>
                      {event.status && (
                        <Badge variant={statusVariant(event.status)}>{event.status}</Badge>
                      )}
                      <span className="font-body text-body-sm text-light-on-surface-subtle">
                        {new Date(event.occurred_at).toLocaleString()}
                      </span>
                    </div>
                    {event.detail && (
                      <p className="font-body text-body-sm text-light-on-surface-muted">
                        {event.detail}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
