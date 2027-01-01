"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Target,
  TrendingDown,
  Users,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Assessment, AssessmentAnalytics } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const masteryVariant = (rate: number) => {
  if (rate >= 0.75) return "success" as const;
  if (rate >= 0.4) return "warning" as const;
  return "danger" as const;
};

const attentionVariant = (reason: string) => {
  if (reason === "Suspended") return "danger" as const;
  if (reason === "Flagged") return "warning" as const;
  if (reason === "Needs follow-up") return "violet" as const;
  return "warning" as const;
};

function Kpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <article className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-2">
      <span className="font-label text-label-md text-light-on-surface-muted">{label}</span>
      <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">{value}</span>
      <span className="font-body text-body-sm text-light-on-surface-subtle">{hint}</span>
    </article>
  );
}

export default function FacultyAnalyticsPage() {
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [data, setData] = useState<AssessmentAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await api.listAssessments();
        if (cancelled) return;
        setAssessments(list);
        if (list.length > 0) {
          setSelected(list[0].id);
        } else {
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load assessments");
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadAnalytics = async (assessmentId: string) => {
    if (!assessmentId) return;
    setLoading(true);
    setError(null);
    try {
      setData(await api.assessmentAnalytics(assessmentId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analytics");
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selected) void loadAnalytics(selected);
  }, [selected]);

  const pct = (value: number) => `${Math.round(value * 100)}%`;

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">Assessment Analytics</h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Cohort performance derived from real submissions, viva answers, practical runs and rubric
            evidence. Nothing here is estimated.
          </p>
        </div>
        {assessments.length > 0 && (
          <label className="flex items-center gap-2 font-label text-label-md text-light-on-surface-muted shrink-0">
            Assessment
            <select
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              className="rounded border border-light-outline-subtle bg-light-surface px-2 py-1.5 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo max-w-xs"
            >
              {assessments.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="font-body text-body-sm">{error}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-light-on-surface-muted font-body text-body-md">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          Loading analytics…
        </div>
      ) : !data ? (
        <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-xl text-center shadow-sm">
          <p className="font-body text-body-sm text-light-on-surface-muted">
            {assessments.length === 0
              ? "No assessments yet. Create one or seed demo data first."
              : "Select an assessment to view its analytics."}
          </p>
        </div>
      ) : (
        <>
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
            <Kpi
              label="Students"
              value={String(data.total_students)}
              hint={`${data.submission_count} submission(s)`}
            />
            <Kpi label="Graded / Reviewed" value={pct(data.completion_rate)} hint="Faculty-approved results" />
            <Kpi
              label="Average Provisional Mark"
              value={data.average_provisional_mark == null ? "—" : String(data.average_provisional_mark)}
              hint="Provisional, pending faculty sign-off"
            />
            <Kpi label="Viva Completion" value={pct(data.viva_completion_rate)} hint="Of all submissions" />
            <Kpi
              label="Practical Completion"
              value={pct(data.practical_completion_rate)}
              hint="Submissions with a sandbox run"
            />
            <Kpi
              label="Needs Attention"
              value={String(data.students_requiring_attention.length)}
              hint="Flagged, low-mark or follow-up"
            />
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
            <div className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
              <div className="px-gutter-lg py-4 border-b border-light-outline-subtle flex items-center justify-between">
                <div>
                  <h2 className="font-title text-title-lg text-light-on-surface">Most challenging concepts</h2>
                  <p className="font-body text-body-sm text-light-on-surface-subtle">
                    Ranked by the share of assessed students who demonstrated strong understanding.
                  </p>
                </div>
                <Target className="w-5 h-5 text-light-warning" aria-hidden="true" />
              </div>
              {data.challenging_concepts.length === 0 ? (
                <p className="px-gutter-lg py-6 font-body text-body-sm text-light-on-surface-muted">
                  No viva evidence yet — concepts appear once students complete a viva.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                        <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Concept</th>
                        <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Strong</th>
                        <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Mastery</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline-subtle">
                      {data.challenging_concepts.map((c) => (
                        <tr key={c.concept} className="hover:bg-light-surface-subtle/50 transition-colors duration-state-change">
                          <td className="px-gutter-lg py-3 font-body text-body-md text-light-on-surface">{c.concept}</td>
                          <td className="px-gutter-lg py-3 font-body text-body-sm text-light-on-surface-muted tabular-nums">
                            {c.students_strong}/{c.students_assessed}
                          </td>
                          <td className="px-gutter-lg py-3">
                            <Badge variant={masteryVariant(c.mastery_rate)}>{pct(c.mastery_rate)}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
              <div className="px-gutter-lg py-4 border-b border-light-outline-subtle flex items-center justify-between">
                <div>
                  <h2 className="font-title text-title-lg text-light-on-surface">Common weak criteria</h2>
                  <p className="font-body text-body-sm text-light-on-surface-subtle">
                    Rubric criteria most often rated Partial or Needs review.
                  </p>
                </div>
                <TrendingDown className="w-5 h-5 text-brand-coral" aria-hidden="true" />
              </div>
              {data.common_mistakes.length === 0 ? (
                <p className="px-gutter-lg py-6 font-body text-body-sm text-light-on-surface-muted">
                  No rubric evidence generated yet.
                </p>
              ) : (
                <ul className="divide-y divide-light-outline-subtle">
                  {data.common_mistakes.map((m) => (
                    <li key={m.criterion} className="px-gutter-lg py-3.5 flex items-center justify-between gap-gutter-md">
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <span className="font-body text-body-md text-light-on-surface">{m.criterion}</span>
                        <span className="font-body text-body-sm text-light-on-surface-subtle">{m.detail}</span>
                      </div>
                      <Badge variant="warning">{m.affected_submissions}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
            <div className="px-gutter-lg py-4 border-b border-light-outline-subtle flex items-center justify-between">
              <div>
                <h2 className="font-title text-title-lg text-light-on-surface">Students requiring attention</h2>
                <p className="font-body text-body-sm text-light-on-surface-subtle">
                  Flagged, low-mark or follow-up submissions — each links straight to its evidence report.
                </p>
              </div>
              <AlertTriangle className="w-5 h-5 text-light-warning" aria-hidden="true" />
            </div>
            {data.students_requiring_attention.length === 0 ? (
              <div className="flex items-center gap-2 px-gutter-lg py-6">
                <CheckCircle2 className="w-4 h-4 text-light-tertiary" aria-hidden="true" />
                <span className="font-body text-body-sm text-light-on-surface-muted">
                  No students currently require attention.
                </span>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                      <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Student</th>
                      <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Reason</th>
                      <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Provisional</th>
                      <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Detail</th>
                      <th scope="col" className="px-gutter-lg py-3 text-right font-label text-label-md text-light-on-surface-muted">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-subtle">
                    {data.students_requiring_attention.map((s) => (
                      <tr key={s.submission_id} className="hover:bg-light-surface-subtle/50 transition-colors duration-state-change">
                        <td className="px-gutter-lg py-3.5 font-body text-body-md font-medium text-light-on-surface">
                          {s.student_identifier}
                        </td>
                        <td className="px-gutter-lg py-3.5">
                          <Badge variant={attentionVariant(s.reason)}>{s.reason}</Badge>
                        </td>
                        <td className="px-gutter-lg py-3.5 font-mono text-mono-sm text-light-on-surface-muted tabular-nums">
                          {s.provisional_mark == null ? "—" : `${s.provisional_mark}/100`}
                        </td>
                        <td className="px-gutter-lg py-3.5 font-body text-body-sm text-light-on-surface-subtle">
                          {s.detail}
                        </td>
                        <td className="px-gutter-lg py-3.5 text-right">
                          <Link href={`/submissions/${s.submission_id}/evidence`}>
                            <Button variant="secondary" size="sm">Review</Button>
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-light-on-surface-subtle" aria-hidden="true" />
            <Link href="/faculty/compare" className="font-label text-label-md text-light-primary hover:underline">
              Compare individual students →
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
