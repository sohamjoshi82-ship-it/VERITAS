"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import {
  AlertCircle,
  ArrowRight,
  Braces,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Loader2,
  MessageSquare,
  Send,
  Sparkles,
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

function intelligenceMeta(
  llmSource: string,
  metadata?: {
    source?: string;
    provider?: string | null;
  } | null
) {
  if (llmSource === "llm_enhanced" || metadata?.provider === "gemini") {
    return {
      label: "Gemini · gemini-helium",
      variant: "violet" as const,
      icon: Sparkles,
    };
  }
  return {
    label: "Core Engine",
    variant: "neutral" as const,
    icon: Braces,
  };
}

function friendlyError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.code === "GEMINI_KEY_MISSING") {
      return "Live Gemini AI viva requires GEMINI_API_KEY to be configured in Settings > Secrets.";
    }
    return err.message || fallback;
  }
  return err instanceof Error ? err.message : fallback;
}

export default function VivaPage() {
  const params = useParams<{ id: string }>();
  const submissionId = params.id;
  const reducedMotion = useReducedMotion();

  const [submission, setSubmission] = useState<Submission | null>(null);
  const [session, setSession] = useState<VivaSession | null>(null);
  const [answerText, setAnswerText] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warningCount, setWarningCount] = useState(0);
  const [intelStage, setIntelStage] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!submitting || session) return;
    setIntelStage(0);
    const timer = setTimeout(() => setIntelStage(1), 1200);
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

  const submitAnswer = async () => {
    if (!session || answerText.trim().length < 2 || submitting) return;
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
        friendlyError(err, "Failed to evaluate your answer. Please try again.")
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitAnswer();
  };

  const handleCopySnippet = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 animate-pulse rounded bg-light-surface-subtle" />
        <div className="h-56 w-full animate-pulse rounded-lg bg-light-surface-subtle" />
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

  const activeSnippet = currentQuestion
    ? getCodeSnippet(
        currentQuestion.source_pointer.start_line,
        currentQuestion.source_pointer.end_line
      )
    : submission?.source_code ?? "";

  const progressPct = session
    ? session.session_status === "completed"
      ? 100
      : Math.round((session.current_question_index / session.questions.length) * 100)
    : 0;

  const wordCount = answerText.trim() ? answerText.trim().split(/\s+/).length : 0;
  const vivaActive = Boolean(session && session.session_status === "in_progress");

  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.28, ease: "easeOut" }}
      className="space-y-6"
    >
      <ProctoringGuard
        active={vivaActive}
        context="AI Viva"
        submissionId={submissionId}
        initialViolationCount={submission?.proctoring_violation_count ?? 0}
        onViolation={setWarningCount}
        enforceFullscreen
      />
      <SubmissionNav submissionId={submissionId} />

      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface text-balance">
            Live Gemini AI Viva
          </h1>
          <p className="mt-1 font-body text-body-md text-light-on-surface-muted">
            Five adaptive oral questions grounded directly in your functions and exact line ranges.
          </p>
          {vivaActive && (
            <div className="mt-2">
              <ProctoringNotice context="AI Viva" violationCount={warningCount} />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {session &&
            (() => {
              const meta = intelligenceMeta(
                session.llm_source,
                session.generation_metadata
              );
              const Icon = meta.icon;
              return (
                <Badge variant={meta.variant}>
                  <Icon className="h-3 w-3" aria-hidden="true" />
                  {meta.label}
                </Badge>
              );
            })()}
          <Link href={`/submissions/${submissionId}/practical`}>
            <Button variant="outline">
              Go to Practical Task
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </Link>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-md border border-light-error-container bg-light-error-container/50 p-3.5 font-body text-body-sm text-light-on-error-container"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {!session ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-light-primary" aria-hidden="true" />
              Start Live Adaptive Viva
            </CardTitle>
            <CardDescription>
              Gemini will analyze <span className="font-mono text-light-on-surface">{submission?.original_filename}</span> and generate 5 escalating oral examination questions anchored to specific line ranges, with adaptive follow-up checks on your answers.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={handleStartViva} disabled={submitting}>
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                )}
                {submitting ? "Generating questions..." : "Start Live AI Viva"}
              </Button>
              <Link href={`/submissions/${submissionId}/analysis`}>
                <Button variant="outline">Review 3D AST First</Button>
              </Link>
            </div>
            {submitting && (
              <div className="flex items-center gap-2 font-body text-body-sm text-light-on-surface-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-light-primary" aria-hidden="true" />
                <span>
                  {intelStage === 0
                    ? "Inspecting AST structure and source code..."
                    : "Drafting 5 line-anchored viva questions with Gemini..."}
                </span>
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Code Context Panel */}
          <div className="lg:col-span-5">
            <Card className="lg:sticky lg:top-20">
              <CardHeader className="flex flex-row items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Code2 className="h-4 w-4 text-light-secondary" aria-hidden="true" />
                    Code Context
                  </CardTitle>
                  <CardDescription className="mt-1 font-mono text-mono-sm">
                    {currentQuestion
                      ? `${currentQuestion.source_pointer.function_name || "module"} · L${currentQuestion.source_pointer.start_line}–L${currentQuestion.source_pointer.end_line}`
                      : "Full submission context"}
                  </CardDescription>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopySnippet(activeSnippet)}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded border border-light-outline-subtle px-2 font-label text-label-sm text-light-on-surface-muted transition-colors hover:bg-light-surface-subtle hover:text-light-on-surface"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-light-tertiary" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                  <span>{copied ? "Copied" : "Copy"}</span>
                </button>
              </CardHeader>
              <CardContent>
                <pre className="max-h-[520px] overflow-auto rounded-md border border-light-outline-subtle bg-light-surface-subtle p-3.5 font-mono text-mono-sm leading-relaxed text-light-on-surface">
                  {activeSnippet}
                </pre>
              </CardContent>
            </Card>
          </div>

          {/* Conversation Thread */}
          <div className="space-y-4 lg:col-span-7">
            <Card>
              <CardContent className="space-y-2 p-4">
                <div className="flex items-center justify-between font-body text-body-sm text-light-on-surface-muted">
                  <span className="font-medium text-light-on-surface">
                    {session.session_status === "completed"
                      ? `Viva completed (${session.questions.length}/${session.questions.length})`
                      : session.pending_followup
                        ? `Question ${session.current_question_index + 1} · Follow-up required`
                        : `Question ${session.current_question_index + 1} of ${session.questions.length}`}
                  </span>
                  <span className="font-mono text-mono-sm tabular-nums">{progressPct}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-light-surface-subtle">
                  <motion.div
                    className="h-full bg-light-primary"
                    initial={false}
                    animate={{ width: `${progressPct}%` }}
                    transition={{ duration: reducedMotion ? 0 : 0.35, ease: "easeOut" }}
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle>Oral Examination Thread</CardTitle>
              </CardHeader>
              <CardContent className="max-h-[540px] space-y-5 overflow-y-auto">
                {session.questions
                  .slice(
                    0,
                    session.current_question_index +
                      (session.session_status === "completed" ? 0 : 1)
                  )
                  .map((q, idx) => {
                    const qAnswers = session.answers.filter((a) => a.question_id === q.id);
                    const qFollowup = session.followups.find((f) => f.question_id === q.id);
                    const diff = difficultyMeta(q.difficulty);

                    return (
                      <div
                        key={q.id}
                        className="space-y-3 border-b border-light-outline-subtle pb-5 last:border-0 last:pb-0"
                      >
                        <div className="space-y-2 rounded-md border border-light-secondary-container bg-light-secondary-container/35 p-4">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-label text-label-sm text-light-on-surface-muted">
                            <span className="font-mono font-semibold text-light-primary">Q{idx + 1}</span>
                            <span>·</span>
                            <Badge variant={diff.variant}>{diff.label}</Badge>
                            <span>·</span>
                            <span>{q.related_concept}</span>
                            <span>·</span>
                            <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-subtle">
                              {q.source_pointer.function_name ? `${q.source_pointer.function_name}() ` : ""}
                              L{q.source_pointer.start_line}–{q.source_pointer.end_line}
                            </span>
                          </div>
                          <p className="font-body text-body-md leading-relaxed text-light-on-surface text-pretty">
                            {q.question_text}
                          </p>
                        </div>

                        {qAnswers.map((ans, aIdx) => (
                          <div key={aIdx} className="space-y-2 pl-4">
                            <div className="rounded-md border border-light-outline-subtle bg-light-surface-subtle p-3.5 font-body text-body-md text-light-on-surface">
                              <div className="mb-1 flex items-center justify-between gap-2 font-label text-label-sm text-light-on-surface-subtle">
                                <span>{ans.is_followup ? "Follow-up response" : "Your response"}</span>
                                {typeof ans.confidence === "number" && (
                                  <span className="font-mono tabular-nums">
                                    Confidence {Math.round(ans.confidence * 100)}%
                                  </span>
                                )}
                              </div>
                              <p className="leading-relaxed">{ans.answer_text}</p>
                            </div>

                            {ans.assessment_note && (
                              <div className="space-y-1.5 rounded-md border border-light-outline-subtle bg-light-surface p-3 font-body text-body-sm">
                                <div className="flex items-center gap-2 font-label text-label-sm">
                                  <span
                                    className={
                                      ans.demonstrates_understanding
                                        ? "text-light-tertiary"
                                        : "text-light-warning"
                                    }
                                  >
                                    {ans.demonstrates_understanding
                                      ? "Demonstrates understanding"
                                      : "Needs deeper clarity"}
                                  </span>
                                  <span className="text-light-on-surface-subtle">· Gemini Examiner</span>
                                </div>
                                <p className="text-light-on-surface-muted">{ans.assessment_note}</p>
                                {ans.evidence && ans.evidence.length > 0 && (
                                  <ul className="space-y-0.5 pt-1 font-mono text-[11px] text-light-on-surface-subtle">
                                    {ans.evidence.map((ev, evIdx) => (
                                      <li key={evIdx}>· {ev}</li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            )}

                            {aIdx === 0 && qFollowup && (
                              <div className="rounded-md border border-light-warning-container bg-light-warning-container/55 p-3.5 font-body text-body-md text-light-on-warning-container">
                                <div className="mb-1 font-label text-label-sm font-semibold">
                                  Adaptive Follow-up Question
                                </div>
                                <p className="leading-relaxed">{qFollowup.followup_question}</p>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })}
              </CardContent>
            </Card>

            {session.session_status === "completed" ? (
              <Card className="border-light-tertiary-container">
                <CardContent className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="h-6 w-6 shrink-0 text-light-tertiary" aria-hidden="true" />
                    <div>
                      <div className="font-title text-title-md text-light-on-surface">
                        Viva Session Completed
                      </div>
                      <div className="font-body text-body-sm text-light-on-surface-muted">
                        All responses are recorded. Continue to Practical Verification or review your evidence dossier.
                      </div>
                    </div>
                  </div>
                  <Link href={`/submissions/${submissionId}/practical`}>
                    <Button>
                      Start Practical Task
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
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
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.preventDefault();
                        submitAnswer();
                      }
                    }}
                    placeholder={
                      session.pending_followup
                        ? "Respond directly to the adaptive follow-up question..."
                        : "Explain how your code works, citing invariants, edge cases, or complexity..."
                    }
                    className="min-h-[110px]"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] tabular-nums text-light-on-surface-subtle">
                      {wordCount} {wordCount === 1 ? "word" : "words"} · Ctrl/Cmd + Enter to submit
                    </span>
                    <Button type="submit" disabled={submitting || answerText.trim().length < 2}>
                      {submitting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {submitting ? "Evaluating with Gemini..." : "Submit Answer"}
                    </Button>
                  </div>
                </form>
              )
            )}
          </div>
        </div>
      )}
    </motion.div>
  );
}
