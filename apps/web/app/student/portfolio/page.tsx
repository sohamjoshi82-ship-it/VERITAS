"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  AlertCircle,
  Award,
  BadgeCheck,
  FlaskConical,
  Loader2,
  Sparkles,
} from "lucide-react";
import { api } from "@/lib/api";
import type { StudentPerformance } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const AchievementMilestones = dynamic(
  () => import("@/components/student-visualizations").then((module) => module.AchievementMilestones),
  { ssr: false, loading: () => <div className="h-64 animate-pulse rounded-xl border border-light-outline-subtle bg-light-surface" aria-label="Loading verified milestones" /> }
);

export default function StudentPortfolioPage() {
  const [data, setData] = useState<StudentPerformance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.studentPerformance());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load your learning portfolio");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-light-on-surface-muted font-body text-body-md">
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
        Building your portfolio…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex flex-col gap-gutter-md">
        <div className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="font-body text-body-sm">{error || "Unable to load portfolio."}</span>
        </div>
        <div>
          <Button variant="secondary" size="sm" onClick={load}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const verified = data.recent_activity.filter((a) => a.reviewed);
  const practicalDone = data.recent_activity.filter((a) => a.practical_passed);

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col gap-1">
        <h1 className="font-headline text-headline-lg text-light-on-surface">Learning Portfolio</h1>
        <p className="font-body text-body-md text-light-on-surface-muted">
          A verifiable record of your demonstrated concepts, practical work, and faculty-approved
          achievements. Unverified items are clearly marked.
        </p>
      </div>

      <section className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
        <article className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-muted">Verified Evidence</span>
            <BadgeCheck className="w-4 h-4 text-light-tertiary" aria-hidden="true" />
          </div>
          <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
            {verified.length}
          </span>
          <span className="font-body text-body-sm text-light-on-surface-subtle">
            Faculty-approved results
          </span>
        </article>
        <article className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-muted">Practical Tasks Passed</span>
            <FlaskConical className="w-4 h-4 text-brand-teal" aria-hidden="true" />
          </div>
          <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
            {practicalDone.length}
          </span>
          <span className="font-body text-body-sm text-light-on-surface-subtle">
            Validated sandbox runs
          </span>
        </article>
        <article className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-muted">Demonstrated Concepts</span>
            <Sparkles className="w-4 h-4 text-brand-blue" aria-hidden="true" />
          </div>
          <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
            {data.strengths.length}
          </span>
          <span className="font-body text-body-sm text-light-on-surface-subtle">
            Strong across viva evidence
          </span>
        </article>
      </section>

      <AchievementMilestones verifiedCount={verified.length} />

      <section className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
        <div className="px-gutter-lg py-4 border-b border-light-outline-subtle">
          <h2 className="font-title text-title-lg text-light-on-surface">Demonstrated concepts</h2>
          <p className="font-body text-body-sm text-light-on-surface-subtle">
            Concepts where viva evidence consistently demonstrated understanding.
          </p>
        </div>
        <div className="p-gutter-lg">
          {data.strengths.length === 0 ? (
            <p className="font-body text-body-sm text-light-on-surface-muted">
              No demonstrated concepts yet — complete a viva to build your portfolio.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {data.strengths.map((item) => (
                <span
                  key={item.concept}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-success-tint text-light-tertiary font-label text-label-md"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  {item.concept}
                  <span className="text-light-on-surface-subtle">
                    {item.viva_understood}/{item.viva_answered}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
        <div className="px-gutter-lg py-4 border-b border-light-outline-subtle flex items-center justify-between">
          <div>
            <h2 className="font-title text-title-lg text-light-on-surface">Faculty-approved achievements</h2>
            <p className="font-body text-body-sm text-light-on-surface-subtle">
              Only results explicitly approved or overridden by faculty appear here.
            </p>
          </div>
          <Award className="w-5 h-5 text-light-warning" aria-hidden="true" />
        </div>
        <div className="p-gutter-lg flex flex-col gap-gutter-md">
          {verified.length === 0 ? (
            <p className="font-body text-body-sm text-light-on-surface-muted">
              No faculty-approved results yet. Provisional marks are never shown as official grades.
            </p>
          ) : (
            verified.map((item) => (
              <div
                key={item.submission_id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm p-gutter-md rounded border border-light-outline-subtle"
              >
                <div className="flex flex-col gap-1 min-w-0">
                  <span className="font-title text-title-md text-light-on-surface truncate">
                    {item.assessment_title || item.original_filename}
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-subtle">
                    {item.reviewed ? "Faculty reviewed" : "Awaiting review"}
                    {item.reviewer_note ? ` • ${item.reviewer_note}` : ""}
                  </span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <Badge variant="success">{item.evidence_status}</Badge>
                  <Link href={`/submissions/${item.submission_id}/evidence`}>
                    <Button variant="secondary" size="sm">View report</Button>
                  </Link>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
