"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, BarChart3, CheckCircle2, Info, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import type { Assessment, InstitutionAnalytics, Teacher } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

function pct(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

function ProgressBar({
  label,
  value,
  max,
  colorClass = "bg-brand-indigo",
  suffix,
}: {
  label: string;
  value: number;
  max: number;
  colorClass?: string;
  suffix?: string;
}) {
  const widthPct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-body-sm">
        <span className="text-light-on-surface truncate pr-2">{label}</span>
        <span className="text-light-on-surface-muted tabular-nums whitespace-nowrap">
          {suffix ?? `${value}`}
        </span>
      </div>
      <div className="h-2.5 w-full rounded-full bg-light-surface-subtle overflow-hidden">
        <div
          className={cn("h-full rounded-full transition-all duration-300", colorClass)}
          style={{ width: `${widthPct}%` }}
        />
      </div>
    </div>
  );
}

export default function AdminAnalyticsPage() {
  const [analytics, setAnalytics] = useState<InstitutionAnalytics | null>(null);
  const [courses, setCourses] = useState<Assessment[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [assessmentId, setAssessmentId] = useState("");
  const [department, setDepartment] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const aid = params.get("assessment_id");
    const dept = params.get("department");
    if (aid) setAssessmentId(aid);
    if (dept) setDepartment(dept);

    api
      .listAssessments({ scope: "all" })
      .then(setCourses)
      .catch(() => setCourses([]));
    api.admin
      .listTeachers()
      .then(setTeachers)
      .catch(() => setTeachers([]));
  }, []);

  const departments = useMemo(() => {
    const set = new Set<string>();
    teachers.forEach((t) => {
      if (t.department) set.add(t.department);
    });
    return Array.from(set).sort();
  }, [teachers]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.admin.analytics({
        assessment_id: assessmentId || undefined,
        department: department || undefined,
        date_from: dateFrom ? new Date(dateFrom).toISOString() : undefined,
        date_to: dateTo ? new Date(`${dateTo}T23:59:59Z`).toISOString() : undefined,
      });
      setAnalytics(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load institution analytics.");
    } finally {
      setLoading(false);
    }
  }, [assessmentId, department, dateFrom, dateTo]);

  useEffect(() => {
    void load();
  }, [load]);

  const maxEngagement = useMemo(
    () => Math.max(1, ...(analytics?.student_engagement.map((e) => e.submissions) ?? [1])),
    [analytics]
  );

  const maxWorkload = useMemo(
    () => Math.max(1, ...(analytics?.teacher_workload.map((w) => w.submissions_in_owned) ?? [1])),
    [analytics]
  );

  const totalReviews = analytics
    ? analytics.review_status.approved +
      analytics.review_status.overridden +
      analytics.review_status.needs_followup +
      analytics.review_status.pending
    : 0;

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Institution Analytics
          </h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Read-only institution-wide student and faculty trends, completion rates, and review outcomes.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {/* Provisional vs Faculty-Confirmed Banner */}
      <div className="flex items-start gap-3 px-gutter-lg py-gutter-md rounded-md bg-warning-tint border border-light-warning-container text-light-on-warning-container">
        <Info className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
        <p className="font-body text-body-sm">
          {analytics?.provisional_note ||
            "Completion, engagement and rubric metrics are provisional AI-derived signals. Only reviews approved or overridden by faculty count as faculty-confirmed results."}
        </p>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md items-end">
        <label className="flex flex-col gap-1.5">
          <span className="font-label text-label-sm text-light-on-surface-muted">Course</span>
          <select
            value={assessmentId}
            onChange={(e) => setAssessmentId(e.target.value)}
            className="rounded border border-light-outline-subtle bg-light-surface px-3 py-2 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo"
          >
            <option value="">All courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-label text-label-sm text-light-on-surface-muted">Department</span>
          <select
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            className="rounded border border-light-outline-subtle bg-light-surface px-3 py-2 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo"
          >
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-label text-label-sm text-light-on-surface-muted">From date</span>
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-label text-label-sm text-light-on-surface-muted">To date</span>
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        </label>
      </div>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 px-4 py-3 rounded bg-light-error-container text-light-on-error-container">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="font-body text-body-sm">{error}</span>
          </div>
          <Button variant="outline" size="sm" onClick={load}>
            Retry
          </Button>
        </div>
      )}

      {loading && !analytics ? (
        <div className="py-12 text-center font-body text-body-sm text-light-on-surface-muted">
          Calculating institution analytics…
        </div>
      ) : analytics ? (
        <>
          {/* KPIs */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
            <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-md shadow-sm">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-sm text-light-on-surface-muted">Submission Rate</span>
                <Badge variant="warning">Provisional</Badge>
              </div>
              <div className="font-headline text-headline-lg text-light-on-surface mt-2 tabular-nums">
                {pct(analytics.submission_completion_rate)}
              </div>
              <div className="font-body text-body-sm text-light-on-surface-subtle mt-1">
                {analytics.total_submissions} submission(s) · {analytics.total_students} student(s)
              </div>
            </div>
            <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-md shadow-sm">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-sm text-light-on-surface-muted">Viva Completion</span>
                <Badge variant="warning">Provisional</Badge>
              </div>
              <div className="font-headline text-headline-lg text-light-on-surface mt-2 tabular-nums">
                {pct(analytics.viva_completion_rate)}
              </div>
              <div className="font-body text-body-sm text-light-on-surface-subtle mt-1">
                Completed AI-assisted viva sessions
              </div>
            </div>
            <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-md shadow-sm">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-sm text-light-on-surface-muted">Practical Completion</span>
                <Badge variant="warning">Provisional</Badge>
              </div>
              <div className="font-headline text-headline-lg text-light-on-surface mt-2 tabular-nums">
                {pct(analytics.practical_completion_rate)}
              </div>
              <div className="font-body text-body-sm text-light-on-surface-subtle mt-1">
                Submissions with executed task
              </div>
            </div>
            <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-md shadow-sm">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-sm text-light-on-surface-muted">Review Turnaround</span>
                <Badge variant="success">Faculty</Badge>
              </div>
              <div className="font-headline text-headline-lg text-light-on-surface mt-2 tabular-nums">
                {analytics.review_turnaround_hours !== null &&
                analytics.review_turnaround_hours !== undefined
                  ? `${analytics.review_turnaround_hours.toFixed(1)}h`
                  : "—"}
              </div>
              <div className="font-body text-body-sm text-light-on-surface-subtle mt-1">
                Avg time from submit to sign-off
              </div>
            </div>
          </section>

          {/* Graphical Completion Overview & Faculty Review Stacked Bar */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
            <section className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-title-lg text-light-on-surface">
                  Completion Pipeline
                </h2>
                <Badge variant="warning">Provisional AI</Badge>
              </div>
              <div className="flex flex-col gap-3">
                <ProgressBar
                  label="Student submission rate"
                  value={Math.round(analytics.submission_completion_rate * 100)}
                  max={100}
                  colorClass="bg-brand-indigo"
                  suffix={pct(analytics.submission_completion_rate)}
                />
                <ProgressBar
                  label="Viva completion rate"
                  value={Math.round(analytics.viva_completion_rate * 100)}
                  max={100}
                  colorClass="bg-brand-teal"
                  suffix={pct(analytics.viva_completion_rate)}
                />
                <ProgressBar
                  label="Practical-task completion rate"
                  value={Math.round(analytics.practical_completion_rate * 100)}
                  max={100}
                  colorClass="bg-light-tertiary"
                  suffix={pct(analytics.practical_completion_rate)}
                />
              </div>
            </section>

            <section
              id="reviews"
              className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-title text-title-lg text-light-on-surface flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-light-tertiary" aria-hidden="true" />
                  Faculty-Confirmed vs Pending
                </h2>
                <Badge variant="success">
                  {analytics.faculty_approved_reviews} confirmed
                </Badge>
              </div>
              <div className="h-4 w-full rounded-full bg-light-surface-subtle overflow-hidden flex">
                {totalReviews > 0 ? (
                  <>
                    <div
                      className="h-full bg-light-tertiary"
                      style={{ width: `${(analytics.review_status.approved / totalReviews) * 100}%` }}
                      title={`Approved: ${analytics.review_status.approved}`}
                    />
                    <div
                      className="h-full bg-brand-indigo"
                      style={{ width: `${(analytics.review_status.overridden / totalReviews) * 100}%` }}
                      title={`Overridden: ${analytics.review_status.overridden}`}
                    />
                    <div
                      className="h-full bg-light-warning"
                      style={{ width: `${(analytics.review_status.needs_followup / totalReviews) * 100}%` }}
                      title={`Needs follow-up: ${analytics.review_status.needs_followup}`}
                    />
                    <div
                      className="h-full bg-light-outline"
                      style={{ width: `${(analytics.review_status.pending / totalReviews) * 100}%` }}
                      title={`Pending: ${analytics.review_status.pending}`}
                    />
                  </>
                ) : null}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-body-sm">
                <div className="p-2.5 rounded bg-light-surface-subtle border border-light-outline-subtle">
                  <div className="font-label text-label-sm text-light-tertiary">Approved</div>
                  <div className="font-title text-title-md tabular-nums mt-0.5">
                    {analytics.review_status.approved}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-light-surface-subtle border border-light-outline-subtle">
                  <div className="font-label text-label-sm text-light-primary">Overridden</div>
                  <div className="font-title text-title-md tabular-nums mt-0.5">
                    {analytics.review_status.overridden}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-light-surface-subtle border border-light-outline-subtle">
                  <div className="font-label text-label-sm text-light-warning">Follow-up</div>
                  <div className="font-title text-title-md tabular-nums mt-0.5">
                    {analytics.review_status.needs_followup}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-light-surface-subtle border border-light-outline-subtle">
                  <div className="font-label text-label-sm text-light-on-surface-muted">Pending</div>
                  <div className="font-title text-title-md tabular-nums mt-0.5">
                    {analytics.review_status.pending}
                  </div>
                </div>
              </div>
            </section>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
            {/* Rubric Outcomes (Stacked Bars) */}
            <section className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-title-lg text-light-on-surface flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-light-primary" aria-hidden="true" />
                  Rubric Outcomes
                </h2>
                <Badge variant="warning">Provisional AI</Badge>
              </div>
              {analytics.rubric_outcomes.length === 0 ? (
                <p className="py-6 text-center font-body text-body-sm text-light-on-surface-muted">
                  No rubric evidence generated in this range yet.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {analytics.rubric_outcomes.map((r) => (
                    <div key={r.criterion_name} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between text-body-sm">
                        <span className="text-light-on-surface truncate pr-2">{r.criterion_name}</span>
                        <span className="text-light-on-surface-subtle tabular-nums whitespace-nowrap">
                          {r.supported} supported · {r.partial} partial · {r.needs_review} review
                        </span>
                      </div>
                      <div className="h-2.5 w-full rounded-full bg-light-surface-subtle overflow-hidden flex">
                        {r.total > 0 && (
                          <>
                            <div className="h-full bg-light-tertiary" style={{ width: `${(r.supported / r.total) * 100}%` }} />
                            <div className="h-full bg-light-warning" style={{ width: `${(r.partial / r.total) * 100}%` }} />
                            <div className="h-full bg-light-error" style={{ width: `${(r.needs_review / r.total) * 100}%` }} />
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Student Engagement by Course */}
            <section className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-4">
              <h2 className="font-title text-title-lg text-light-on-surface">
                Student Engagement by Course
              </h2>
              {analytics.student_engagement.length === 0 ? (
                <p className="py-6 text-center font-body text-body-sm text-light-on-surface-muted">
                  No submissions in this range.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {analytics.student_engagement.map((e) => (
                    <ProgressBar
                      key={e.assessment_id}
                      label={e.assessment_title}
                      value={e.submissions}
                      max={maxEngagement}
                      colorClass="bg-brand-teal"
                      suffix={`${e.submissions} sub · ${e.viva_completed} viva · ${e.students} stu`}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Faculty Engagement & Workload (Read-only) */}
          <section className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-4">
            <div>
              <h2 className="font-title text-title-lg text-light-on-surface">
                Faculty Engagement &amp; Workload (Read-only)
              </h2>
              <p className="font-body text-body-sm text-light-on-surface-subtle">
                Courses owned and submission volume per faculty member.
              </p>
            </div>
            {analytics.teacher_workload.length === 0 ? (
              <p className="py-6 text-center font-body text-body-sm text-light-on-surface-muted">
                No faculty workload data for the selected filters.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {analytics.teacher_workload.map((tw) => (
                  <ProgressBar
                    key={tw.teacher_id}
                    label={tw.teacher_name}
                    value={tw.submissions_in_owned}
                    max={maxWorkload}
                    colorClass="bg-brand-indigo"
                    suffix={`${tw.assessments_owned} course(s) · ${tw.submissions_in_owned} sub`}
                  />
                ))}
              </div>
            )}
          </section>

          <p className="font-body text-body-sm text-light-on-surface-subtle">
            Analytics generated: {new Date(analytics.generated_at).toLocaleString()}
          </p>
        </>
      ) : null}
    </div>
  );
}
