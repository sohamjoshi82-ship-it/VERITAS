"use client";

import React, { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  AlertCircle,
  Award,
  Bell,
  CalendarClock,
  CheckCircle2,
  CircleDashed,
  ClipboardList,
  FileCheck2,
  FileCode2,
  Lightbulb,
  MessageSquareCode,
  Play,
  Sparkles,
  TrendingUp,
  Upload,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Assessment, StudentPerformance, Submission } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonCard, SkeletonMetric } from "@/components/ui/skeleton";
import { Reveal, RevealItem } from "@/components/ui/motion";
import { useAuth } from "@/components/auth-context";

const RoleAvatar = dynamic(() => import("@/components/role-avatar"), {
  ssr: false,
  loading: () => <div className="h-32 w-36 animate-pulse rounded-lg bg-light-surface-subtle" aria-label="Loading student avatar" />,
});

const stageProgress = (s: Submission) => {
  const stages = [
    s.analysis_status === "completed",
    s.viva_status === "completed",
    s.practical_status === "passed",
    s.evidence_status === "approved" || s.evidence_status === "overridden",
  ];
  return { pct: Math.round((stages.filter(Boolean).length / stages.length) * 100), stages };
};

const TYPE_LABEL: Record<string, string> = {
  programming: "Programming",
  sql: "SQL",
  theory: "Theory",
  mixed: "Mixed",
};

function greetingForHour(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function firstName(name?: string | null): string {
  if (!name) return "there";
  return name.trim().split(/\s+/)[0] || "there";
}

export default function StudentDashboardPage() {
  const { user } = useAuth();
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [performance, setPerformance] = useState<StudentPerformance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const [a, s, p] = await Promise.all([
          api.listAssessments(),
          api.listSubmissions(),
          api.studentPerformance().catch(() => null),
        ]);
        setAssessments(a);
        setSubmissions(s);
        setPerformance(p);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load student data");
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const latestSubmission = submissions[0] ?? null;
  const approvedResults = submissions.filter(
    (s) => s.evidence_status === "approved" || s.evidence_status === "overridden"
  );

  const greeting = useMemo(
    () => `${greetingForHour(new Date().getHours())}, ${firstName(user?.name)}`,
    [user?.name]
  );

  const inProgressCount = submissions.filter(
    (s) => !(s.evidence_status === "approved" || s.evidence_status === "overridden")
  ).length;

  // Real, backend-derived signals only — never fabricated.
  const strengths = performance?.strengths ?? [];
  const mastery = performance?.concept_mastery ?? [];
  const recommendations = performance?.recommendations ?? [];
  const activity = performance?.recent_activity ?? [];

  const avatarMessage = useMemo(() => {
    if (loading) return undefined;
    if (approvedResults.length > 0)
      return `You have ${approvedResults.length} verified result${approvedResults.length === 1 ? "" : "s"}. Keep it up!`;
    if (inProgressCount > 0) return "You're mid-verification — finish your viva and practical to unlock results.";
    if (assessments.length > 0) return "Ready when you are. Submit your Python work to begin verification.";
    return "Welcome to VERITAS! Your assessments will appear here.";
  }, [loading, approvedResults.length, inProgressCount, assessments.length]);

  return (
    <div className="flex flex-col gap-gutter-xl">
      {error && (
        <div className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="font-body text-body-sm">{error}</span>
        </div>
      )}

      {/* Welcome & primary action banner */}
      <section className="bg-light-surface border border-light-outline-subtle rounded-lg p-gutter-lg lg:p-gutter-xl shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-gutter-lg">
        <div className="flex flex-col gap-gutter-xs max-w-2xl">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant="warning">
              <MessageSquareCode className="w-3.5 h-3.5" aria-hidden="true" />
              Code Understanding Verified
            </Badge>
            {user?.university_name && <Badge variant="blue">{user.university_name}</Badge>}
          </div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">{greeting}</h1>
          <p className="font-body text-body-md text-light-on-surface-muted text-pretty">
            Submit your Python assignment, complete the code-grounded AI viva, then verify your
            understanding with a sandboxed practical task.
          </p>
        </div>
        <RoleAvatar role="student" name={user?.name || "Student"} message={avatarMessage} />
        <div className="flex items-center gap-gutter-sm shrink-0">
          {latestSubmission ? (
            <Link href={`/submissions/${latestSubmission.id}/analysis`}>
              <Button size="lg">
                <Play className="w-4 h-4" aria-hidden="true" />
                Continue Verification
              </Button>
            </Link>
          ) : (
            <Link href="/student/submit">
              <Button size="lg">
                <Upload className="w-4 h-4" aria-hidden="true" />
                New Submission
              </Button>
            </Link>
          )}
        </div>
      </section>

      {/* Progress summary */}
      <Reveal className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => <SkeletonMetric key={i} />)
        ) : (
          <>
            <RevealItem>
              <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-2 h-full">
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-md text-light-on-surface-muted">Verified results</span>
                  <CheckCircle2 className="w-4 h-4 text-light-tertiary" aria-hidden="true" />
                </div>
                <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">{approvedResults.length}</span>
                <span className="font-body text-body-sm text-light-on-surface-subtle">Faculty-approved</span>
              </div>
            </RevealItem>
            <RevealItem>
              <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-2 h-full">
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-md text-light-on-surface-muted">In verification</span>
                  <CircleDashed className="w-4 h-4 text-light-primary" aria-hidden="true" />
                </div>
                <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">{inProgressCount}</span>
                <span className="font-body text-body-sm text-light-on-surface-subtle">Awaiting completion</span>
              </div>
            </RevealItem>
            <RevealItem>
              <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-2 h-full">
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-md text-light-on-surface-muted">Practical pass rate</span>
                  <TrendingUp className="w-4 h-4 text-brand-teal" aria-hidden="true" />
                </div>
                <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
                  {performance ? `${Math.round(performance.practical_pass_rate * 100)}%` : "—"}
                </span>
                <span className="font-body text-body-sm text-light-on-surface-subtle">Validated sandbox runs</span>
              </div>
            </RevealItem>
            <RevealItem>
              <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-2 h-full">
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-md text-light-on-surface-muted">Viva completion</span>
                  <MessageSquareCode className="w-4 h-4 text-brand-blue" aria-hidden="true" />
                </div>
                <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
                  {performance ? `${Math.round(performance.viva_completion_rate * 100)}%` : "—"}
                </span>
                <span className="font-body text-body-sm text-light-on-surface-subtle">Of started assessments</span>
              </div>
            </RevealItem>
          </>
        )}
      </Reveal>

      {/* Available assessments */}
      <section className="flex flex-col gap-gutter-md">
        <div className="flex items-center justify-between">
          <h2 className="font-headline text-headline-md text-light-on-surface flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-light-primary" aria-hidden="true" />
            Upcoming assessments
          </h2>
          <Link href="/student/submit" className="font-label text-label-md text-light-primary hover:underline">
            Submit to an assessment
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-lg items-stretch">
            {Array.from({ length: 3 }).map((_, i) => (
              <SkeletonCard key={i} />
            ))}
          </div>
        ) : assessments.length === 0 ? (
          <div className="bg-light-surface border border-light-outline-subtle rounded-md shadow-sm">
            <EmptyState
              icon={ClipboardList}
              title="No published assessments yet"
              description="Once faculty publish an assessment it will appear here, ready for you to submit your Python work."
            />
          </div>
        ) : (
          <Reveal className="grid grid-cols-1 md:grid-cols-3 gap-gutter-lg items-stretch">
            {assessments.map((a) => {
              const sub = submissions.find((s) => s.assessment_id === a.id) ?? null;
              const progress = sub ? stageProgress(sub) : null;
              const done = progress?.pct === 100;
              return (
                <RevealItem key={a.id} className="h-full">
                  <article className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col justify-between gap-gutter-md h-full transition-colors duration-state-change hover:border-light-primary">
                    <div className="flex flex-col gap-gutter-md">
                      <header className="flex items-start justify-between gap-2">
                        {sub ? (
                          <Badge variant={done ? "success" : "warning"}>
                            <MessageSquareCode className="w-3.5 h-3.5" aria-hidden="true" />
                            {done ? "Verified" : "In Progress"}
                          </Badge>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-light-surface-subtle text-light-on-surface-muted font-label text-label-sm">
                            <CircleDashed className="w-3.5 h-3.5" aria-hidden="true" />
                            Not Started
                          </span>
                        )}
                        <Badge variant="blue">
                          {TYPE_LABEL[a.assessment_type] ?? a.assessment_type ?? "Programming"}
                        </Badge>
                      </header>
                      <div className="flex flex-col gap-1">
                        <h3 className="font-title text-title-lg text-light-on-surface">{a.title}</h3>
                        <p className="font-body text-body-sm text-light-on-surface-subtle line-clamp-2">
                          {a.description}
                        </p>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-body text-body-sm text-light-on-surface-muted">Progress</span>
                          <span className="font-mono text-mono-sm text-light-on-surface tabular-nums">
                            {progress?.pct ?? 0}%
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-light-surface-subtle overflow-hidden">
                          <div
                            className="h-full bg-brand-indigo rounded-full transition-[width] duration-surface-enter ease-surface-enter"
                            style={{ width: `${progress?.pct ?? 0}%` }}
                          />
                        </div>
                      </div>
                    </div>
                    <footer className="pt-gutter-md border-t border-light-outline-subtle flex items-center justify-between">
                      <span className="font-body text-body-sm text-light-on-surface-subtle">
                        {a.questions?.length
                          ? `${a.questions.length} question${a.questions.length === 1 ? "" : "s"}`
                          : `${a.rubric_criteria.length} rubric criteria`}
                      </span>
                      <Link href={`/student/assessments/${a.id}`}>
                        <Button size="sm">Open Assessment</Button>
                      </Link>
                    </footer>
                  </article>
                </RevealItem>
              );
            })}
          </Reveal>
        )}
      </section>

      {/* Activity feed, achievements, submissions, results */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
        <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-lg text-light-on-surface flex items-center gap-2">
              <Bell className="w-4 h-4 text-light-primary" aria-hidden="true" />
              Your activity
            </h2>
            <Link href="/student/history" className="font-label text-label-md text-light-primary hover:underline">
              Full history
            </Link>
          </div>
          {loading ? (
            <div className="flex flex-col gap-3 py-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-12 rounded bg-light-surface-subtle animate-pulse" />
              ))}
            </div>
          ) : activity.length === 0 ? (
            <EmptyState
              icon={FileCode2}
              title="No activity recorded yet"
              description="Your submission, viva and practical milestones will appear here."
            />
          ) : (
            <ol className="flex flex-col">
              {activity.slice(0, 5).map((item, idx) => (
                <li key={item.submission_id} className="flex gap-3 py-2.5">
                  <div className="flex flex-col items-center">
                    <span
                      className={`mt-0.5 w-2.5 h-2.5 rounded-full shrink-0 ${
                        item.reviewed ? "bg-light-tertiary" : "bg-brand-indigo"
                      }`}
                    />
                    {idx < Math.min(activity.length, 5) - 1 && (
                      <span className="w-px flex-1 bg-light-outline-subtle my-1" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-body text-body-sm text-light-on-surface truncate">
                      {item.assessment_title || item.original_filename || "Assessment"}
                    </p>
                    <p className="font-body text-body-sm text-light-on-surface-subtle">
                      {item.reviewed ? "Faculty reviewed" : item.evidence_status?.replace(/_/g, " ") || "pending"}
                      {" • "}
                      {new Date(item.submitted_at).toLocaleDateString()}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-lg text-light-on-surface flex items-center gap-2">
              <Award className="w-4 h-4 text-light-warning" aria-hidden="true" />
              Recent achievements
            </h2>
            <Link href="/student/portfolio" className="font-label text-label-md text-light-primary hover:underline">
              Portfolio
            </Link>
          </div>
          {loading ? (
            <div className="flex flex-col gap-3 py-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-10 rounded bg-light-surface-subtle animate-pulse" />
              ))}
            </div>
          ) : strengths.length === 0 ? (
            <EmptyState
              icon={Sparkles}
              title="No demonstrated concepts yet"
              description="Complete a viva to build a verified record of your understanding."
            />
          ) : (
            <div className="flex flex-wrap gap-2">
              {strengths.slice(0, 8).map((item) => (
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

      {/* Skill insights & recommendations */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
        <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-lg text-light-on-surface">Skill insights</h2>
            <Link href="/student/performance" className="font-label text-label-md text-light-primary hover:underline">
              Details
            </Link>
          </div>
          {loading ? (
            <div className="flex flex-col gap-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-8 rounded bg-light-surface-subtle animate-pulse" />
              ))}
            </div>
          ) : mastery.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="No skill evidence yet"
              description="Concept mastery is derived only from viva answers that demonstrated understanding."
            />
          ) : (
            <ul className="flex flex-col gap-2.5">
              {mastery.slice(0, 6).map((item) => {
                const strengthPct =
                  item.viva_answered > 0 ? Math.round((item.viva_understood / item.viva_answered) * 100) : 0;
                const tone =
                  item.mastery === "Strong"
                    ? "bg-light-tertiary"
                    : item.mastery === "Developing"
                    ? "bg-brand-blue"
                    : item.mastery === "Needs improvement"
                    ? "bg-brand-amber"
                    : "bg-light-outline";
                return (
                  <li key={item.concept} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-body text-body-sm text-light-on-surface truncate">{item.concept}</span>
                      <Badge
                        variant={
                          item.mastery === "Strong"
                            ? "success"
                            : item.mastery === "Developing"
                            ? "blue"
                            : item.mastery === "Needs improvement"
                            ? "warning"
                            : "neutral"
                        }
                      >
                        {item.mastery}
                      </Badge>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-light-surface-subtle overflow-hidden">
                      <div className={`h-full rounded-full ${tone}`} style={{ width: `${strengthPct}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
          <h2 className="font-title text-title-lg text-light-on-surface flex items-center gap-2">
            <Lightbulb className="w-4 h-4 text-light-primary" aria-hidden="true" />
            Recommendations
          </h2>
          {loading ? (
            <div className="flex flex-col gap-3">
              {Array.from({ length: 2 }).map((_, i) => (
                <div key={i} className="h-16 rounded bg-light-surface-subtle animate-pulse" />
              ))}
            </div>
          ) : recommendations.length === 0 ? (
            <EmptyState
              icon={Lightbulb}
              title="No recommendations yet"
              description="Complete a viva to receive evidence-based, per-concept recommendations."
            />
          ) : (
            <div className="flex flex-col gap-gutter-md">
              {recommendations.slice(0, 4).map((rec, idx) => (
                <div
                  key={`${rec.concept}-${idx}`}
                  className="flex items-start gap-3 p-gutter-md rounded border border-light-outline-subtle"
                >
                  <span className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 bg-primary-tint text-light-primary">
                    <Lightbulb className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <div className="flex flex-col gap-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-title text-title-md text-light-on-surface">{rec.concept}</span>
                      <Badge
                        variant={
                          rec.focus === "strength" ? "success" : rec.focus === "improve" ? "warning" : "neutral"
                        }
                      >
                        {rec.focus === "strength" ? "Strength" : rec.focus === "improve" ? "Improve" : "Not assessed"}
                      </Badge>
                    </div>
                    <span className="font-body text-body-sm text-light-on-surface-muted">{rec.message}</span>
                    <span className="font-body text-body-sm text-light-on-surface">{rec.suggested_task}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Recent submissions & evaluation results */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-lg">
        <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-lg text-light-on-surface">Recently submitted</h2>
            <Link href="/student/submit" className="font-label text-label-md text-light-primary hover:underline">
              New submission
            </Link>
          </div>
          {loading ? (
            <div className="flex flex-col gap-3 py-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-12 rounded bg-light-surface-subtle animate-pulse" />
              ))}
            </div>
          ) : submissions.length === 0 ? (
            <EmptyState
              icon={Upload}
              title="No submissions yet"
              description="Submit a Python file to start the analysis and viva flow."
            />
          ) : (
            <div className="divide-y divide-light-outline-subtle">
              {submissions.slice(0, 5).map((s) => {
                const verified = s.evidence_status === "approved" || s.evidence_status === "overridden";
                return (
                  <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded flex items-center justify-center shrink-0 ${
                          verified ? "bg-success-tint text-light-tertiary" : "bg-primary-tint text-light-primary"
                        }`}
                      >
                        {verified ? (
                          <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <FileCode2 className="w-4 h-4" aria-hidden="true" />
                        )}
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className="font-title text-title-md text-light-on-surface truncate">
                          {s.original_filename}
                        </span>
                        <span className="font-body text-body-sm text-light-on-surface-subtle">
                          {new Date(s.submitted_at).toLocaleDateString()}
                        </span>
                      </div>
                    </div>
                    <Badge
                      variant={
                        s.evidence_status === "approved"
                          ? "success"
                          : s.evidence_status === "overridden"
                          ? "violet"
                          : s.evidence_status === "needs_followup"
                          ? "warning"
                          : "neutral"
                      }
                      className="shrink-0"
                    >
                      {s.evidence_status || "pending"}
                    </Badge>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between">
            <h2 className="font-title text-title-lg text-light-on-surface">Recent evaluation results</h2>
          </div>
          {loading ? (
            <div className="flex flex-col gap-3 py-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-12 rounded bg-light-surface-subtle animate-pulse" />
              ))}
            </div>
          ) : approvedResults.length === 0 ? (
            <EmptyState
              icon={CheckCircle2}
              title="No approved results yet"
              description="Provisional marks appear once faculty approve your evidence report."
            />
          ) : (
            <div className="divide-y divide-light-outline-subtle">
              {approvedResults.slice(0, 5).map((s) => (
                <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="flex flex-col min-w-0">
                    <span className="font-title text-title-md text-light-on-surface truncate">
                      {s.assessment_title || s.original_filename}
                    </span>
                    <span className="font-body text-body-sm text-light-on-surface-subtle">
                      {s.student_identifier} • {new Date(s.submitted_at).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="inline-flex items-center gap-1 font-mono text-mono-md font-medium text-light-tertiary">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Approved
                    </span>
                    <Link
                      href={`/submissions/${s.id}/evidence`}
                      className="px-2.5 py-1 rounded border border-light-outline text-light-on-surface font-label text-label-sm hover:bg-light-surface-subtle transition-colors duration-state-change"
                    >
                      Report
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
