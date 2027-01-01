"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Code2,
  Loader2,
  MessageSquare,
  Send,
  Sparkles,
  ShieldCheck,
  Braces,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { Submission, VivaSession } from "@/lib/types";
import { SubmissionNav } from "@/components/submission-nav";
import { ProctoringGuard, ProctoringNotice } from "@/components/proctoring-guard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";

const DIFFICULTY_META: Record<
  string,
  { label: string; variant: "success" | "blue" | "violet" | "warning" }
> = {
  foundational: { label: "Foundational", variant: "success" },
  intermediate: { label: "Intermediate", variant: "blue" },
  advanced: { label: "Advanced", variant: "violet" },
  challenge: { label: "Challenge", variant: "warning" },
};

function difficultyMeta(difficulty: string) {
  return (
    DIFFICULTY_META[(difficulty || "").toLowerCase()] ?? {
      label: difficulty || "Standard",
      variant: "neutral" as const,
    }
  );
}

/**
 * Maps the engine's generation source to a student-friendly label.
 * Raw provider/diagnostic errors are deliberately never surfaced here.
 */
function intelligenceMeta(
  llmSource: string,
  metadata?: {
    source?: string;
    provider?: string | null;
    provider_configured?: boolean | null;
    provider_available?: boolean | null;
  } | null
) {
  const provider = metadata?.provider
    ? metadata.provider.replace(/^\w/, (c) => c.toUpperCase())
    : null;
  switch (llmSource) {
    case "llm_enhanced":
      return {
        label: provider ? `Enhanced · ${provider}` : "Enhanced",
        variant: "violet" as const,
        icon: Sparkles,
      };
    case "demo_cache":
      return {
        label: "Offline Sample",
        variant: "violet" as const,
        icon: Sparkles,
      };
    case "rule_based":
    default:
      return {
        label: "Core Engine",
        variant: "success" as const,
        icon: Braces,
      };
  }
}

/**
 * Converts an unknown error into a student-safe message. Server/provider
 * diagnostics (5xx) are intentionally collapsed to a neutral message and are
 * never surfaced verbatim to students.
 */
function friendlyError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status >= 500) return fallback;
    return err.message;
  }
  return fallback;
}

export default function VivaPage() {
  const params = useParams<{ id: string }>();
  const submissionId = params.id;

  const [submission, setSubmission] = useState<Submission | null>(null);
  const [session, setSession] = useState<VivaSession | null>(null);
  const [answerText, setAnswerText] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Running proctoring warning count (seeded from the submission on load).
  const [warningCount, setWarningCount] = useState(0);
  // 0 = analyzing code, 1 = preparing questions (reflects real pipeline stages).
  const [intelStage, setIntelStage] = useState(0);

  useEffect(() => {
    if (!submitting || session) return;
    setIntelStage(0);
    const timer = setTimeout(() => setIntelStage(1), 1400);
    return () => clearTimeout(timer);
  }, [submitting, session]);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const sub = await api.getSubmission(submissionId);
        setSubmission(sub);
        setWarningCount(sub.proctoring_violation_count ?? 0);
        try {
          const existing = await api.getViva(submissionId);
          setSession(existing);
        } catch {
          // Not started yet
          setSession(null);
        }
      } catch (err) {
        setError(friendlyError(err, "Failed to load the viva."));
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [submissionId]);

  const handleStartViva = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const started = await api.startViva(submissionId);
      setSession(started);
    } catch (err) {
      setError(friendlyError(err, "Failed to start the viva. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || answerText.trim().length < 2) return;
    const currentQ = session.questions[session.current_question_index];
    if (!currentQ) return;

    setSubmitting(true);
    setError(null);
    try {
      const res = await api.answerViva(session.id, {
        question_id: currentQ.id,
        answer_text: answerText.trim(),
        is_followup: Boolean(session.pending_followup),
      });
      setSession(res.session);
      setAnswerText("");
    } catch (err) {
      setError(
        friendlyError(err, "Failed to submit your answer. Please try again.")
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="font-body text-body-sm text-light-on-surface-subtle">
        Loading AI Viva...
      </div>
    );
  }

  const currentQuestion =
    session && session.session_status === "in_progress"
      ? session.questions[session.current_question_index]
      : null;

  const getCodeSnippet = (startLine: number, endLine: number) => {
    if (!submission?.source_code) return "";
    const lines = submission.source_code.split("\n");
    const s = Math.max(0, startLine - 1);
    const e = Math.min(lines.length, endLine);
    return lines
      .slice(s, e)
      .map((line, idx) => `${String(s + idx + 1).padStart(3, " ")} | ${line}`)
      .join("\n");
  };

  const progressPct = session
    ? session.session_status === "completed"
      ? 100
      : Math.round((session.current_question_index / session.questions.length) * 100)
    : 0;

  const vivaActive = Boolean(session && session.session_status === "in_progress");

  return (
    <div className="space-y-6">
      <ProctoringGuard
        active={vivaActive}
        context="AI Viva"
        submissionId={submissionId}
        initialViolationCount={submission?.proctoring_violation_count ?? 0}
        onViolation={setWarningCount}
        enforceFullscreen
      />
      <SubmissionNav submissionId={submissionId} />

      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Personalized AI Viva
          </h1>
          <p className="font-body text-body-md text-light-on-surface-subtle mt-1">
            Five code-grounded questions referencing your submitted functions and line ranges.
          </p>
          {vivaActive && (
            <div className="mt-2">
              <ProctoringNotice context="AI Viva" violationCount={warningCount} />
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {session &&
            (() => {
              const meta = intelligenceMeta(
                session.llm_source,
                session.generation_metadata
              );
              const Icon = meta.icon;
              return (
                <Badge variant={meta.variant}>
                  <Icon className="h-3 w-3" />
                  {meta.label}
                </Badge>
              );
            })()}
          <Link href={`/submissions/${submissionId}/practical`}>
            <Button variant="outline">
              Go to Practical Task
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!session ? (
        <Card>
          <CardHeader>
            <CardTitle>Start Viva Session</CardTitle>
            <CardDescription>
              VERITAS will generate 5 personalized questions anchored to{" "}
              {submission?.original_filename}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button onClick={handleStartViva} disabled={submitting}>
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <MessageSquare className="h-4 w-4" />
              )}
              {submitting ? "Preparing Your Viva..." : "Start AI Viva"}
            </Button>
            {submitting && (
              <div className="flex items-center gap-2 font-body text-body-sm text-light-on-surface-subtle">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>
                  {intelStage === 0
                    ? "Analyzing submitted code..."
                    : "Preparing personalized questions..."}
                </span>
              </div>
            )}
            {!submitting && (
              <div className="flex items-center gap-2 font-body text-body-sm text-light-on-surface-subtle">
                <ShieldCheck className="h-3.5 w-3.5 text-light-tertiary" />
                <span>
                  Runs fully on the built-in engine — no internet or external AI
                  required.
                </span>
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Code Context Panel (left) */}
          <div className="lg:col-span-5">
            <Card className="lg:sticky lg:top-20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Code2 className="h-4 w-4 text-light-secondary" />
                  Code Context
                </CardTitle>
                <CardDescription>
                  {currentQuestion
                    ? `${
                        currentQuestion.source_pointer.function_name || "Module"
                      } · Lines ${currentQuestion.source_pointer.start_line}–${
                        currentQuestion.source_pointer.end_line
                      }`
                    : "Full submission context"}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <pre className="max-h-[520px] overflow-auto rounded border border-light-outline-subtle bg-light-surface-subtle p-3 font-mono text-mono-sm leading-relaxed text-light-on-surface">
                  {currentQuestion
                    ? getCodeSnippet(
                        currentQuestion.source_pointer.start_line,
                        currentQuestion.source_pointer.end_line
                      )
                    : submission?.source_code}
                </pre>
              </CardContent>
            </Card>
          </div>

          {/* Conversation Thread (right) */}
          <div className="space-y-4 lg:col-span-7">
            {/* Progress */}
            <Card>
              <CardContent className="space-y-2 p-4">
                <div className="flex items-center justify-between font-body text-body-sm text-light-on-surface-muted">
                  <span>
                    {session.session_status === "completed"
                      ? "Viva Completed (5/5 Questions)"
                      : `Question ${session.current_question_index + 1} of ${
                          session.questions.length
                        }`}
                  </span>
                  <span>{progressPct}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-light-surface-subtle">
                  <div
                    className="h-full bg-light-primary transition-all duration-surface-enter"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </CardContent>
            </Card>

            {/* Conversation History */}
            <Card>
              <CardHeader>
                <CardTitle>Conversation History</CardTitle>
              </CardHeader>
              <CardContent className="max-h-[520px] space-y-4 overflow-y-auto">
                {session.questions
                  .slice(
                    0,
                    session.current_question_index +
                      (session.session_status === "completed" ? 0 : 1)
                  )
                  .map((q, idx) => {
                    const qAnswers = session.answers.filter(
                      (a) => a.question_id === q.id
                    );
                    const qFollowup = session.followups.find(
                      (f) => f.question_id === q.id
                    );
                    const diff = difficultyMeta(q.difficulty);

                    return (
                      <div
                        key={q.id}
                        className="space-y-2 border-b border-light-outline-subtle pb-4 last:border-0"
                      >
                        <div className="space-y-1.5 rounded-md border border-light-secondary-container bg-light-secondary-container/40 p-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="blue">Q{idx + 1}</Badge>
                            {q.category && (
                              <Badge variant="neutral">{q.category}</Badge>
                            )}
                            <Badge variant={diff.variant}>{diff.label}</Badge>
                            <Badge variant="neutral">{q.related_concept}</Badge>
                            <Badge variant="violet">
                              {q.source_pointer.function_name
                                ? `${q.source_pointer.function_name}() `
                                : ""}
                              L{q.source_pointer.start_line}–L{q.source_pointer.end_line}
                            </Badge>
                          </div>
                          <p className="font-body text-body-md text-light-on-surface">
                            {q.question_text}
                          </p>
                        </div>

                        {qAnswers.map((ans, aIdx) => (
                          <div key={aIdx} className="space-y-2 pl-4">
                            <div className="rounded-md border border-light-outline-subtle bg-light-surface-subtle p-3 font-body text-body-md text-light-on-surface">
                              <div className="mb-1 font-label text-label-sm text-light-on-surface-subtle">
                                {ans.is_followup ? "Follow-up Answer" : "Your Answer"}
                              </div>
                              {ans.answer_text}
                            </div>
                            {ans.assessment_note && (
                              <div className="px-1 font-body text-body-sm italic text-light-on-surface-subtle">
                                Examiner note: {ans.assessment_note}
                              </div>
                            )}
                            {aIdx === 0 && qFollowup && (
                              <div className="rounded-md border border-light-warning-container bg-light-warning-container/60 p-3 font-body text-body-md text-light-on-warning-container">
                                <div className="mb-1 font-label text-label-sm text-light-warning">
                                  Adaptive Follow-up Question
                                </div>
                                {qFollowup.followup_question}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })}
              </CardContent>
            </Card>

            {/* Answer Input or Completed Banner */}
            {session.session_status === "completed" ? (
              <Card className="border-light-tertiary-container">
                <CardContent className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="h-6 w-6 shrink-0 text-light-tertiary" />
                    <div>
                      <div className="font-title text-title-md text-light-on-surface">
                        Viva Session Completed
                      </div>
                      <div className="font-body text-body-sm text-light-on-surface-subtle">
                        Proceed to Practical Verification to test code modification in Docker.
                      </div>
                    </div>
                  </div>
                  <Link href={`/submissions/${submissionId}/practical`}>
                    <Button>
                      Start Practical Task
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ) : (
              currentQuestion && (
                <form
                  onSubmit={handleSubmitAnswer}
                  className="space-y-3 rounded-md border border-light-outline-subtle bg-light-surface p-4 shadow-sm"
                >
                  <Textarea
                    required
                    minLength={2}
                    value={answerText}
                    onChange={(e) => setAnswerText(e.target.value)}
                    placeholder={
                      session.pending_followup
                        ? "Answer the follow-up question..."
                        : "Explain your reasoning clearly..."
                    }
                  />
                  <div className="flex justify-end">
                    <Button type="submit" disabled={submitting}>
                      <Send className="h-3.5 w-3.5" />
                      {submitting ? "Evaluating..." : "Submit Answer"}
                    </Button>
                  </div>
                </form>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
