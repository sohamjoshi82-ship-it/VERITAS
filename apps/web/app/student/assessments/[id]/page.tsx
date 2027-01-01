"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CalendarClock,
  Clock,
  Database,
  FileText,
  Info,
  Languages,
  ListChecks,
  Play,
  Table2,
  Terminal,
  Trophy,
} from "lucide-react";
import { api } from "@/lib/api";
import type { AssessmentPreview, PreviewQuestion } from "@/lib/types";
import { Markdown } from "@/components/markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SkeletonCard } from "@/components/ui/skeleton";

const TYPE_LABEL: Record<string, string> = {
  programming: "Programming",
  sql: "SQL",
  theory: "Theory",
  mixed: "Mixed",
};

function formatDate(value?: string | null): string {
  if (!value) return "No deadline";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "No deadline";
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function Mono({ children }: { children: React.ReactNode }) {
  return (
    <pre className="mt-1 overflow-x-auto rounded border border-light-outline-subtle bg-light-surface-subtle p-3 font-mono text-mono-sm text-light-on-surface whitespace-pre-wrap">
      {children || "—"}
    </pre>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-label text-label-sm text-light-on-surface-subtle uppercase tracking-wide">
        {label}
      </span>
      <div className="font-body text-body-sm text-light-on-surface-muted">{children}</div>
    </div>
  );
}

function QuestionBlock({ q, index }: { q: PreviewQuestion; index: number }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="flex flex-col gap-1 min-w-0">
          <CardTitle className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary-tint font-label text-label-sm text-light-primary shrink-0">
              {index + 1}
            </span>
            <span className="truncate">{q.title}</span>
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2 mt-1">
            <Badge variant="violet">{q.submission_type}</Badge>
            <Badge variant="warning">{q.marks} marks</Badge>
            {q.hidden_test_count > 0 && (
              <span className="inline-flex items-center gap-1 font-body text-body-sm text-light-on-surface-subtle">
                <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                {q.hidden_test_count} hidden test{q.hidden_test_count === 1 ? "" : "s"}
              </span>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {q.statement ? (
          <Markdown content={q.statement} />
        ) : (
          <p className="font-body text-body-sm text-light-on-surface-subtle italic">
            No statement provided.
          </p>
        )}

        {(q.input_format || q.output_format) && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {q.input_format && (
              <div className="rounded border border-light-outline-subtle p-3">
                <span className="font-label text-label-sm text-light-on-surface-subtle uppercase">
                  Input format
                </span>
                <div className="mt-1">
                  <Markdown content={q.input_format} />
                </div>
              </div>
            )}
            {q.output_format && (
              <div className="rounded border border-light-outline-subtle p-3">
                <span className="font-label text-label-sm text-light-on-surface-subtle uppercase">
                  Output format
                </span>
                <div className="mt-1">
                  <Markdown content={q.output_format} />
                </div>
              </div>
            )}
          </div>
        )}

        {q.constraints && (
          <div className="rounded border border-light-outline-subtle p-3">
            <span className="font-label text-label-sm text-light-on-surface-subtle uppercase">
              Constraints
            </span>
            <div className="mt-1">
              <Markdown content={q.constraints} />
            </div>
          </div>
        )}

        {q.submission_type === "code" && (
          <div className="flex flex-col gap-1.5">
            <span className="font-label text-label-sm text-light-on-surface-subtle uppercase flex items-center gap-1.5">
              <Languages className="h-3.5 w-3.5" aria-hidden="true" />
              Allowed languages
            </span>
            {q.allowed_languages.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {q.allowed_languages.map((l) => (
                  <Badge key={l} variant="blue">
                    {l}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="font-body text-body-sm text-light-on-surface-subtle">
                No permitted runtimes are currently provisioned for this question.
              </p>
            )}
          </div>
        )}

        {q.samples.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="font-label text-label-sm text-light-on-surface-subtle uppercase">
              Sample input / output
            </span>
            {q.samples.map((s, i) => (
              <div
                key={i}
                className="grid grid-cols-1 gap-3 rounded border border-light-outline-subtle p-3 sm:grid-cols-2"
              >
                <div>
                  <span className="font-label text-label-sm text-light-on-surface-subtle">Input</span>
                  <Mono>{s.input}</Mono>
                </div>
                <div>
                  <span className="font-label text-label-sm text-light-on-surface-subtle">Output</span>
                  <Mono>{s.output}</Mono>
                </div>
                {s.explanation && (
                  <div className="sm:col-span-2 font-body text-body-sm text-light-on-surface-muted">
                    {s.explanation}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {q.visible_tests.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="font-label text-label-sm text-light-on-surface-subtle uppercase">
              Visible test cases
            </span>
            {q.visible_tests.map((t, i) => (
              <div
                key={i}
                className="grid grid-cols-1 gap-3 rounded border border-light-outline-subtle p-3 sm:grid-cols-2"
              >
                <div>
                  <span className="font-label text-label-sm text-light-on-surface-subtle">{t.name} — stdin</span>
                  <Mono>{t.stdin}</Mono>
                </div>
                <div>
                  <span className="font-label text-label-sm text-light-on-surface-subtle">
                    expected stdout
                  </span>
                  <Mono>{t.expected_stdout}</Mono>
                </div>
              </div>
            ))}
          </div>
        )}

        {q.submission_type === "sql" && (
          <div className="flex flex-col gap-3">
            <span className="font-label text-label-sm text-light-on-surface-subtle uppercase flex items-center gap-1.5">
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
              Database schema
            </span>
            {q.sql_tables.length === 0 ? (
              <p className="font-body text-body-sm text-light-on-surface-subtle">
                No table description provided.
              </p>
            ) : (
              q.sql_tables.map((t) => (
                <div key={t.name} className="rounded border border-light-outline-subtle p-3">
                  <div className="flex items-center gap-2">
                    <Table2 className="h-4 w-4 text-light-primary" aria-hidden="true" />
                    <span className="font-mono text-mono-sm font-medium text-light-on-surface">
                      {t.name}
                    </span>
                  </div>
                  {t.description && (
                    <p className="mt-1 font-body text-body-sm text-light-on-surface-muted">
                      {t.description}
                    </p>
                  )}
                  {t.columns.length > 0 && (
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full border-collapse text-left">
                        <thead>
                          <tr>
                            <th className="border border-light-outline-subtle bg-light-surface-subtle px-3 py-1.5 font-label text-label-sm text-light-on-surface">
                              Column
                            </th>
                            <th className="border border-light-outline-subtle bg-light-surface-subtle px-3 py-1.5 font-label text-label-sm text-light-on-surface">
                              Type
                            </th>
                            <th className="border border-light-outline-subtle bg-light-surface-subtle px-3 py-1.5 font-label text-label-sm text-light-on-surface">
                              Description
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {t.columns.map((c) => (
                            <tr key={c.name}>
                              <td className="border border-light-outline-subtle px-3 py-1.5 font-mono text-mono-sm text-light-on-surface">
                                {c.name}
                              </td>
                              <td className="border border-light-outline-subtle px-3 py-1.5 font-mono text-mono-sm text-light-on-surface-muted">
                                {c.type}
                              </td>
                              <td className="border border-light-outline-subtle px-3 py-1.5 font-body text-body-sm text-light-on-surface-muted">
                                {c.description || "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ))
            )}
            {q.sql_sample_data && (
              <div className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-light-on-surface-subtle">Sample data</span>
                <Mono>{q.sql_sample_data}</Mono>
              </div>
            )}
          </div>
        )}

        {q.submission_type === "theory" && (
          <p className="flex items-center gap-2 font-body text-body-sm text-light-on-surface-subtle">
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            Written response — reviewed by faculty.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export default function AssessmentPreviewPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const assessmentId = params.id;

  const [preview, setPreview] = useState<AssessmentPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Read-only: this call never starts a timer or creates an attempt.
    api
      .getAssessmentPreview(assessmentId)
      .then(setPreview)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load assessment"))
      .finally(() => setLoading(false));
  }, [assessmentId]);

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      await api.startAttempt(assessmentId);
      router.push(`/student/assessments/${assessmentId}/workspace`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start assessment");
      setStarting(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl flex flex-col gap-gutter-lg">
        <SkeletonCard />
        <SkeletonCard />
        <SkeletonCard />
      </div>
    );
  }

  if (error && !preview) {
    return (
      <div className="mx-auto max-w-3xl">
        <div className="flex items-center gap-2 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
        <div className="mt-4">
          <Link href="/student">
            <Button variant="outline" size="sm">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to dashboard
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  if (!preview) return null;

  const hasActive = Boolean(preview.active_attempt);

  return (
    <div className="mx-auto max-w-5xl flex flex-col gap-gutter-lg">
      <div>
        <Link
          href="/student"
          className="inline-flex items-center gap-1.5 font-label text-label-md text-light-primary hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to dashboard
        </Link>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <section className="bg-light-surface border border-light-outline-subtle rounded-lg p-gutter-lg lg:p-gutter-xl shadow-sm flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="violet">{TYPE_LABEL[preview.assessment_type] ?? preview.assessment_type}</Badge>
          <Badge variant={preview.status === "published" ? "success" : "neutral"}>{preview.status}</Badge>
          <span className="inline-flex items-center gap-1.5 font-label text-label-md text-light-on-surface-muted">
            <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
            {preview.total_marks} marks
          </span>
          <span className="inline-flex items-center gap-1.5 font-label text-label-md text-light-on-surface-muted">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {preview.duration_minutes ? `${preview.duration_minutes} minutes` : "No time limit"}
          </span>
          <span className="inline-flex items-center gap-1.5 font-label text-label-md text-light-on-surface-muted">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            {formatDate(preview.deadline)}
          </span>
        </div>

        <h1 className="font-headline text-headline-lg text-light-on-surface">{preview.title}</h1>
        {preview.description && <Markdown content={preview.description} />}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="Questions">{preview.questions.length}</Field>
          <Field label="Allowed languages">
            {preview.allowed_languages.length ? preview.allowed_languages.join(", ") : "—"}
          </Field>
          <Field label="Attempts submitted">{preview.submitted_attempt_count}</Field>
        </div>

        <div className="flex items-start gap-2 rounded border border-light-outline-subtle bg-light-surface-subtle p-3">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-light-primary" aria-hidden="true" />
          <p className="font-body text-body-sm text-light-on-surface-muted">
            Reviewing this page does <strong>not</strong> start the timer and does not consume an
            attempt. The clock only begins when you click{" "}
            <strong>{hasActive ? "Resume Assessment" : "Start Assessment"}</strong>
            {preview.duration_minutes
              ? ` (${preview.duration_minutes} minute limit per faculty settings).`
              : "."}
          </p>
        </div>

        <div>
          <Button size="lg" onClick={start} disabled={starting}>
            <Play className="h-4 w-4" aria-hidden="true" />
            {starting ? "Opening workspace…" : hasActive ? "Resume Assessment" : "Start Assessment"}
          </Button>
        </div>
      </section>

      {preview.instructions && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-light-primary" aria-hidden="true" />
              Instructions
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Markdown content={preview.instructions} />
          </CardContent>
        </Card>
      )}

      {preview.requirements && (
        <Card>
          <CardHeader>
            <CardTitle>Submission requirements</CardTitle>
          </CardHeader>
          <CardContent>
            <Markdown content={preview.requirements} />
          </CardContent>
        </Card>
      )}

      {preview.rubric_criteria.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Evaluation rubric</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {preview.rubric_criteria.map((c) => (
              <div
                key={c.name}
                className="flex items-start justify-between gap-3 rounded border border-light-outline-subtle p-3"
              >
                <div className="min-w-0">
                  <span className="font-title text-title-md text-light-on-surface">{c.name}</span>
                  <p className="font-body text-body-sm text-light-on-surface-muted">{c.description}</p>
                </div>
                {c.weight != null && <Badge variant="neutral">{c.weight}%</Badge>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <section className="flex flex-col gap-gutter-md">
        <h2 className="font-headline text-headline-md text-light-on-surface flex items-center gap-2">
          <Terminal className="h-4 w-4 text-light-primary" aria-hidden="true" />
          All questions ({preview.questions.length})
        </h2>
        {preview.questions.length === 0 ? (
          <div className="rounded-md border border-light-outline-subtle bg-light-surface p-gutter-lg text-center font-body text-body-sm text-light-on-surface-subtle">
            This assessment has no configured questions yet.
          </div>
        ) : (
          preview.questions.map((q, i) => <QuestionBlock key={q.id} q={q} index={i} />)
        )}
      </section>

      <div className="sticky bottom-4 z-10 flex justify-end">
        <div className="rounded-md border border-light-outline-subtle bg-light-surface p-2 shadow-lg">
          <Button size="lg" onClick={start} disabled={starting}>
            <Play className="h-4 w-4" aria-hidden="true" />
            {starting ? "Opening workspace…" : hasActive ? "Resume Assessment" : "Start Assessment"}
          </Button>
        </div>
      </div>
    </div>
  );
}
