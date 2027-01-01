"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import Editor from "@monaco-editor/react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  Info,
  Loader2,
  Play,
  Save,
  Send,
  Terminal,
  XCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import type {
  AssessmentPreview,
  AttemptSubmitResponse,
  AttemptSummary,
  LanguageInfo,
  PreviewQuestion,
  QuestionResult,
  RunCodeResponse,
  RunSqlResponse,
} from "@/lib/types";
import { Markdown } from "@/components/markdown";
import { ProctoringGuard, ProctoringNotice } from "@/components/proctoring-guard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface Draft {
  language: string;
  codeByLang: Record<string, string>;
  query: string;
  text: string;
}

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "neutral"> = {
  passed: "success",
  completed: "success",
  recorded: "success",
  failed: "warning",
  not_attempted: "neutral",
  timeout: "danger",
  error: "danger",
  compile_error: "danger",
  runtime_error: "danger",
  infrastructure_error: "danger",
};

function formatClock(seconds: number): string {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function Mono({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <pre
      className={
        "overflow-x-auto rounded border border-light-outline-subtle bg-light-surface-subtle p-3 font-mono text-mono-sm text-light-on-surface whitespace-pre-wrap " +
        (className ?? "")
      }
    >
      {children}
    </pre>
  );
}

export default function AssessmentWorkspacePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const assessmentId = params.id;

  const [languages, setLanguages] = useState<LanguageInfo[]>([]);
  const [preview, setPreview] = useState<AssessmentPreview | null>(null);
  const [attempt, setAttempt] = useState<AttemptSummary | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [stdin, setStdin] = useState("");
  const [running, setRunning] = useState<null | "run" | "tests" | "sql">(null);
  const [codeResult, setCodeResult] = useState<RunCodeResponse | null>(null);
  const [sqlResult, setSqlResult] = useState<RunSqlResponse | null>(null);
  const [results, setResults] = useState<AttemptSubmitResponse | null>(null);

  const [remaining, setRemaining] = useState<number | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [submitting, setSubmitting] = useState(false);
  const [showStatement, setShowStatement] = useState(true);
  const [proctoringCount, setProctoringCount] = useState(0);
  const [editorTheme, setEditorTheme] = useState<"light" | "vs-dark">("light");

  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;

  useEffect(() => {
    setEditorTheme(
      typeof document !== "undefined" && document.documentElement.classList.contains("dark")
        ? "vs-dark"
        : "light"
    );
  }, []);

  // Initial load: never creates an attempt — the workspace requires one.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const [langs, pv, active] = await Promise.all([
          api.listLanguages(),
          api.getAssessmentPreview(assessmentId),
          api.getActiveAttempt(assessmentId),
        ]);
        if (cancelled) return;
        if (!active) {
          router.replace(`/student/assessments/${assessmentId}`);
          return;
        }
        setLanguages(langs);
        setPreview(pv);
        setAttempt(active);

        const byId = new Map(langs.map((l) => [l.id, l]));
        const next: Record<string, Draft> = {};
        for (const q of pv.questions) {
          const answer = active.answers.find((a) => a.question_id === q.id);
          const configured = q.allowed_languages.length
            ? q.allowed_languages
            : pv.allowed_languages;
          const permitted = configured.filter((l) => byId.has(l));
          const language = answer?.language && byId.has(answer.language)
            ? answer.language
            : permitted[0] ?? "";
          const codeByLang: Record<string, string> = {};
          if (answer?.code) codeByLang[language] = answer.code;
          next[q.id] = {
            language,
            codeByLang,
            query: answer?.query ?? "",
            text: answer?.text_answer ?? "",
          };
        }
        setDrafts(next);
        setProctoringCount(0);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to open the workspace");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [assessmentId, router]);

  // Countdown timer driven by the faculty-configured duration.
  useEffect(() => {
    if (!attempt?.expires_at) {
      setRemaining(null);
      return;
    }
    const deadline = Date.parse(attempt.expires_at);
    const tick = () => setRemaining(Math.max(0, Math.floor((deadline - Date.now()) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [attempt?.expires_at]);

  const questions = preview?.questions ?? [];
  const activeQuestion: PreviewQuestion | undefined = questions[activeIndex];
  const expired = remaining !== null && remaining <= 0;
  const submitted = attempt?.status === "submitted";

  const languagesById = useMemo(
    () => new Map(languages.map((l) => [l.id, l])),
    [languages]
  );

  const permittedFor = useCallback(
    (q: PreviewQuestion): string[] => {
      const configured = q.allowed_languages.length ? q.allowed_languages : preview?.allowed_languages ?? [];
      return configured.filter((l) => languagesById.has(l));
    },
    [preview?.allowed_languages, languagesById]
  );

  const payloadFor = useCallback(
    (q: PreviewQuestion | undefined): Record<string, unknown> => {
      if (!q) return {};
      const draft = draftsRef.current[q.id];
      if (!draft) return {};
      if (q.submission_type === "sql") return { query: draft.query };
      if (q.submission_type === "theory") return { text_answer: draft.text };
      const permitted = permittedFor(q);
      const language = permitted.includes(draft.language) ? draft.language : permitted[0] ?? "";
      return { language, code: draft.codeByLang[language] ?? "" };
    },
    [permittedFor]
  );

  const saveAnswer = useCallback(
    async (q: PreviewQuestion | undefined) => {
      if (!attempt || !q || submitted || expired) return;
      setSaveState("saving");
      try {
        await api.saveAttemptAnswer(attempt.id, q.id, payloadFor(q));
        setSaveState("saved");
      } catch {
        setSaveState("error");
      }
    },
    [attempt, submitted, expired, payloadFor]
  );

  // Autosave the active question shortly after the last edit.
  const activePayload = useMemo(
    () => JSON.stringify(payloadFor(activeQuestion)),
    [payloadFor, activeQuestion]
  );

  useEffect(() => {
    if (!attempt || !activeQuestion || submitted || expired) return;
    const id = window.setTimeout(() => {
      void saveAnswer(activeQuestion);
    }, 1200);
    return () => window.clearTimeout(id);
  }, [activePayload, attempt, activeQuestion, submitted, expired, saveAnswer]);

  const updateDraft = (qid: string, patch: Partial<Draft>) => {
    setDrafts((prev) => ({ ...prev, [qid]: { ...prev[qid], ...patch } }));
  };

  const setCode = (qid: string, lang: string, code: string) => {
    setDrafts((prev) => {
      const draft = prev[qid];
      if (!draft) return prev;
      return {
        ...prev,
        [qid]: { ...draft, language: lang, codeByLang: { ...draft.codeByLang, [lang]: code } },
      };
    });
  };

  const switchLanguage = (qid: string, nextLang: string) => {
    setDrafts((prev) => {
      const draft = prev[qid];
      if (!draft) return prev;
      const starter = languagesById.get(nextLang)?.starter_code ?? "";
      return {
        ...prev,
        [qid]: {
          ...draft,
          language: nextLang,
          codeByLang: {
            ...draft.codeByLang,
            [nextLang]: draft.codeByLang[nextLang] ?? starter,
          },
        },
      };
    });
    setCodeResult(null);
  };

  const run = async (mode: "run" | "tests") => {
    if (!activeQuestion || !attempt) return;
    setError(null);
    setSqlResult(null);
    setCodeResult(null);
    setRunning(mode);
    try {
      const payload = payloadFor(activeQuestion);
      const res = await api.runCode({
        language: String(payload.language ?? ""),
        code: String(payload.code ?? ""),
        mode,
        stdin: mode === "run" ? stdin : "",
        assessment_id: assessmentId,
        question_id: activeQuestion.id,
      });
      setCodeResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Execution failed");
    } finally {
      setRunning(null);
    }
  };

  const runSqlQuery = async () => {
    if (!activeQuestion) return;
    setError(null);
    setCodeResult(null);
    setSqlResult(null);
    setRunning("sql");
    try {
      const res = await api.runSql({
        query: draftsRef.current[activeQuestion.id]?.query ?? "",
        assessment_id: assessmentId,
        question_id: activeQuestion.id,
      });
      setSqlResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Query failed");
    } finally {
      setRunning(null);
    }
  };

  const submit = async () => {
    if (!attempt) return;
    const confirmed = window.confirm(
      "Submit this assessment now? Your saved answers will be graded against the configured test cases and sent for faculty review. This cannot be undone."
    );
    if (!confirmed) return;
    setSubmitting(true);
    setError(null);
    try {
      // Persist the active answer just before grading.
      await saveAnswerForSubmit();
      const res = await api.submitAttempt(attempt.id, {
        proctoring_violation_count: proctoringCount,
      });
      setResults(res);
      setAttempt({ ...attempt, status: "submitted", submitted_at: res.submitted_at });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Submission failed");
    } finally {
      setSubmitting(false);
    }
  };

  const saveAnswerForSubmit = useCallback(async () => {
    if (!attempt || !activeQuestion) return;
    try {
      await api.saveAttemptAnswer(attempt.id, activeQuestion.id, payloadFor(activeQuestion));
    } catch {
      /* the grader reads the last persisted answer; a failed autosave is surfaced in results */
    }
  }, [attempt, activeQuestion, payloadFor]);

  // ---------------------------------------------------------------------------
  // Terminal states
  // ---------------------------------------------------------------------------

  if (loading) {
    return (
      <div className="flex items-center gap-2 font-body text-body-md text-light-on-surface-muted">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Preparing your workspace…
      </div>
    );
  }

  if (!attempt || !preview) {
    return (
      <div className="mx-auto max-w-3xl">
        <div className="flex items-center gap-2 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error ?? "This assessment is not available."}</span>
        </div>
        <div className="mt-4">
          <Link href={`/student/assessments/${assessmentId}`}>
            <Button variant="outline" size="sm">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to preview
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  if (results || submitted) {
    return (
      <div className="mx-auto max-w-4xl flex flex-col gap-gutter-lg">
        <div className="flex flex-col gap-2">
          <Badge variant="success">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Submitted
          </Badge>
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            {preview.title}
          </h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Your work has been graded by real sandbox execution and handed to faculty for
            verification.
          </p>
        </div>

        {results && (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Provisional results</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="font-headline text-headline-md text-light-on-surface tabular-nums">
                    {results.total_marks_awarded} / {results.total_marks_available}
                  </span>
                  <Badge variant="warning">Provisional</Badge>
                </div>
                <p className="flex items-start gap-2 font-body text-body-sm text-light-on-surface-subtle">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {results.provisional_note}
                </p>
                <div className="divide-y divide-light-outline-subtle">
                  {results.results.map((r: QuestionResult) => (
                    <div key={r.question_id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="font-title text-title-md text-light-on-surface block truncate">
                          {r.title}
                        </span>
                        <span className="font-body text-body-sm text-light-on-surface-subtle">
                          {r.detail}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge variant={STATUS_TONE[r.status] ?? "neutral"}>{r.status}</Badge>
                        <span className="font-mono text-mono-sm text-light-on-surface tabular-nums">
                          {r.marks_awarded ?? 0}/{r.marks_available}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </>
        )}

        <div className="flex gap-3">
          <Link href={`/submissions/${results?.submission_id ?? ""}/analysis`}>
            {results?.submission_id ? (
              <Button>View analysis</Button>
            ) : (
              <Button variant="outline" disabled>
                Analysis pending
              </Button>
            )}
          </Link>
          <Link href="/student">
            <Button variant="outline">Back to dashboard</Button>
          </Link>
        </div>
      </div>
    );
  }

  const q = activeQuestion;
  const draft = q ? drafts[q.id] : undefined;
  const permitted = q ? permittedFor(q) : [];
  const currentLang = draft?.language ?? "";
  const monacoId = languagesById.get(currentLang)?.monaco_id ?? "plaintext";
  const code = draft ? draft.codeByLang[currentLang] ?? languagesById.get(currentLang)?.starter_code ?? "" : "";

  return (
    <div className="flex flex-col gap-gutter-lg">
      <ProctoringGuard active context="assessment" onViolation={setProctoringCount} />

      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <Link
            href={`/student/assessments/${assessmentId}`}
            className="inline-flex items-center gap-1.5 font-label text-label-md text-light-primary hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Assessment details
          </Link>
          <h1 className="font-headline text-headline-md text-light-on-surface">{preview.title}</h1>
          <ProctoringNotice context="assessment" violationCount={proctoringCount} />
        </div>
        <div className="flex items-center gap-3">
          <span
            className={
              "inline-flex items-center gap-2 rounded-md border px-3 py-2 font-mono text-mono-md tabular-nums " +
              (expired
                ? "border-light-error-container bg-light-error-container text-light-on-error-container"
                : "border-light-outline-subtle bg-light-surface text-light-on-surface")
            }
          >
            <Clock className="h-4 w-4" aria-hidden="true" />
            {remaining === null ? "No time limit" : formatClock(remaining)}
          </span>
          <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-light-on-surface-subtle">
            {saveState === "saving" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {saveState === "saved" && <Save className="h-3.5 w-3.5 text-light-tertiary" />}
            {saveState === "error" && <AlertCircle className="h-3.5 w-3.5 text-light-error" />}
            {saveState === "saving"
              ? "Saving…"
              : saveState === "saved"
              ? "Autosaved"
              : saveState === "error"
              ? "Autosave failed"
              : "Autosave on"}
          </span>
          <Button onClick={submit} disabled={submitting}>
            <Send className="h-4 w-4" aria-hidden="true" />
            {submitting ? "Submitting…" : "Submit assessment"}
          </Button>
        </div>
      </div>

      {expired && (
        <div className="flex items-center gap-2 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <Clock className="h-4 w-4 shrink-0" />
          <span>
            Time is up. Editing and running are disabled — submit your saved work to finish.
          </span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr] gap-gutter-lg items-start">
        {/* Question navigator */}
        <aside className="flex flex-col gap-2 lg:sticky lg:top-20">
          {questions.map((question, i) => {
            const d = drafts[question.id];
            const answered =
              question.submission_type === "sql"
                ? Boolean(d?.query?.trim())
                : question.submission_type === "theory"
                ? Boolean(d?.text?.trim())
                : Boolean(d && Object.values(d.codeByLang).some((c) => c.trim()));
            return (
              <button
                key={question.id}
                type="button"
                onClick={() => {
                  void saveAnswer(activeQuestion);
                  setActiveIndex(i);
                  setCodeResult(null);
                  setSqlResult(null);
                }}
                className={
                  "flex items-center justify-between gap-2 rounded border px-3 py-2 text-left transition-colors " +
                  (i === activeIndex
                    ? "border-light-primary bg-primary-tint"
                    : "border-light-outline-subtle bg-light-surface hover:bg-light-surface-subtle")
                }
              >
                <span className="min-w-0">
                  <span className="block truncate font-label text-label-md text-light-on-surface">
                    {i + 1}. {question.title}
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-subtle">
                    {question.submission_type} · {question.marks} marks
                  </span>
                </span>
                {answered && (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-light-tertiary" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </aside>

        {/* Working area */}
        <div className="flex flex-col gap-gutter-md min-w-0">
          {!q || !draft ? (
            <Card>
              <CardContent className="py-gutter-lg text-center font-body text-body-sm text-light-on-surface-subtle">
                This assessment has no questions to answer.
              </CardContent>
            </Card>
          ) : (
            <>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-3">
                  <CardTitle>
                    {activeIndex + 1}. {q.title}
                  </CardTitle>
                  <div className="flex items-center gap-2">
                    <Badge variant="violet">{q.submission_type}</Badge>
                    <Badge variant="warning">{q.marks} marks</Badge>
                    <button
                      type="button"
                      onClick={() => setShowStatement((v) => !v)}
                      className="inline-flex items-center gap-1 font-label text-label-sm text-light-primary hover:underline"
                    >
                      {showStatement ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      {showStatement ? "Hide" : "Show"} problem
                    </button>
                  </div>
                </CardHeader>
                {showStatement && (
                  <CardContent className="flex flex-col gap-3 border-t border-light-outline-subtle pt-3">
                    <Markdown content={q.statement} />
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {q.input_format && (
                        <div className="rounded border border-light-outline-subtle p-3">
                          <span className="font-label text-label-sm text-light-on-surface-subtle uppercase">
                            Input
                          </span>
                          <Markdown content={q.input_format} />
                        </div>
                      )}
                      {q.output_format && (
                        <div className="rounded border border-light-outline-subtle p-3">
                          <span className="font-label text-label-sm text-light-on-surface-subtle uppercase">
                            Output
                          </span>
                          <Markdown content={q.output_format} />
                        </div>
                      )}
                    </div>
                    {q.constraints && (
                      <div className="rounded border border-light-outline-subtle p-3">
                        <span className="font-label text-label-sm text-light-on-surface-subtle uppercase">
                          Constraints
                        </span>
                        <Markdown content={q.constraints} />
                      </div>
                    )}
                    {q.samples.length > 0 && (
                      <div className="flex flex-col gap-2">
                        {q.samples.map((s, i) => (
                          <div
                            key={i}
                            className="grid grid-cols-1 gap-3 rounded border border-light-outline-subtle p-3 sm:grid-cols-2"
                          >
                            <div>
                              <span className="font-label text-label-sm text-light-on-surface-subtle">
                                Sample input
                              </span>
                              <Mono>{s.input}</Mono>
                            </div>
                            <div>
                              <span className="font-label text-label-sm text-light-on-surface-subtle">
                                Sample output
                              </span>
                              <Mono>{s.output}</Mono>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {q.submission_type === "sql" && q.sql_tables.length > 0 && (
                      <div className="flex flex-col gap-2">
                        <span className="font-label text-label-sm text-light-on-surface-subtle uppercase flex items-center gap-1.5">
                          <Database className="h-3.5 w-3.5" aria-hidden="true" />
                          Schema
                        </span>
                        {q.sql_tables.map((t) => (
                          <div key={t.name} className="rounded border border-light-outline-subtle p-3">
                            <span className="font-mono text-mono-sm text-light-on-surface">{t.name}</span>
                            {t.description && (
                              <p className="font-body text-body-sm text-light-on-surface-muted">{t.description}</p>
                            )}
                            <span className="mt-1 block font-mono text-mono-sm text-light-on-surface-subtle">
                              {t.columns.map((c) => `${c.name} ${c.type}`).join(", ")}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                )}
              </Card>

              {q.submission_type === "theory" ? (
                <Card>
                  <CardHeader>
                    <CardTitle>Written response</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <textarea
                      value={draft.text}
                      disabled={expired}
                      onChange={(e) => updateDraft(q.id, { text: e.target.value })}
                      placeholder="Write your answer here…"
                      className="min-h-[260px] w-full rounded border border-light-outline bg-light-surface p-3 font-body text-body-md text-light-on-surface focus:border-brand-indigo focus:outline-none focus:ring-2 focus:ring-primary-border disabled:opacity-60"
                    />
                  </CardContent>
                </Card>
              ) : q.submission_type === "sql" ? (
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between gap-3">
                    <CardTitle>SQL query</CardTitle>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={runSqlQuery}
                        disabled={running !== null || expired || !draft.query.trim()}
                      >
                        {running === "sql" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        Run query
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="overflow-hidden rounded border border-light-outline-subtle">
                      <Editor
                        height="240px"
                        language="sql"
                        theme={editorTheme}
                        value={draft.query}
                        onChange={(v) => updateDraft(q.id, { query: v ?? "" })}
                        options={{
                          readOnly: expired,
                          minimap: { enabled: false },
                          fontSize: 13,
                          scrollBeyondLastLine: false,
                          tabSize: 2,
                          wordWrap: "on",
                        }}
                      />
                    </div>
                    <p className="mt-2 font-body text-body-sm text-light-on-surface-subtle">
                      Read-only queries only (SELECT). The query runs inside an isolated,
                      throwaway database built from the sample schema.
                    </p>
                  </CardContent>
                </Card>
              ) : (
                <Card>
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
                    <CardTitle>Code</CardTitle>
                    <div className="flex flex-wrap items-center gap-2">
                      {permitted.length === 0 ? (
                        <span className="font-body text-body-sm text-light-error">
                          No permitted runtime is available for this question.
                        </span>
                      ) : (
                        <select
                          value={currentLang}
                          disabled={expired}
                          onChange={(e) => switchLanguage(q.id, e.target.value)}
                          className="h-8 rounded border border-light-outline bg-light-surface px-2 font-body text-body-sm text-light-on-surface focus:border-brand-indigo focus:outline-none"
                          aria-label="Programming language"
                        >
                          {permitted.map((l) => (
                            <option key={l} value={l}>
                              {languagesById.get(l)?.label ?? l}
                            </option>
                          ))}
                        </select>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => run("run")}
                        disabled={running !== null || expired || !permitted.length}
                      >
                        {running === "run" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        Run
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => run("tests")}
                        disabled={running !== null || expired || !permitted.length}
                        title="Run the question's visible test cases"
                      >
                        {running === "tests" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Terminal className="h-3.5 w-3.5" />
                        )}
                        Run tests
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <div className="overflow-hidden rounded border border-light-outline-subtle">
                      <Editor
                        height="420px"
                        language={monacoId}
                        theme={editorTheme}
                        value={code}
                        onChange={(v) => setCode(q.id, currentLang, v ?? "")}
                        options={{
                          readOnly: expired,
                          minimap: { enabled: false },
                          fontSize: 13,
                          scrollBeyondLastLine: false,
                          tabSize: 2,
                          wordWrap: "on",
                          automaticLayout: true,
                        }}
                      />
                    </div>

                    <details className="rounded border border-light-outline-subtle p-3">
                      <summary className="cursor-pointer font-label text-label-md text-light-on-surface-muted">
                        Custom input (stdin) — used by “Run”
                      </summary>
                      <textarea
                        value={stdin}
                        disabled={expired}
                        onChange={(e) => setStdin(e.target.value)}
                        placeholder="Program input…"
                        className="mt-2 min-h-[80px] w-full rounded border border-light-outline bg-light-surface p-2 font-mono text-mono-sm text-light-on-surface focus:border-brand-indigo focus:outline-none"
                      />
                    </details>
                  </CardContent>
                </Card>
              )}

              {/* Execution output */}
              {sqlResult && (
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between">
                    <CardTitle>Query result</CardTitle>
                    <span className="font-body text-body-sm text-light-on-surface-subtle tabular-nums">
                      {sqlResult.row_count} row{sqlResult.row_count === 1 ? "" : "s"} ·{" "}
                      {sqlResult.execution_time.toFixed(3)}s
                      {sqlResult.truncated ? " · truncated" : ""}
                    </span>
                  </CardHeader>
                  <CardContent>
                    {sqlResult.error ? (
                      <div className="rounded border border-light-error-container bg-light-error-container/50 p-3 font-mono text-mono-sm text-light-on-error-container">
                        {sqlResult.error}
                      </div>
                    ) : sqlResult.columns.length === 0 ? (
                      <p className="font-body text-body-sm text-light-on-surface-subtle">
                        Statement executed — no rows returned.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left">
                          <thead>
                            <tr>
                              {sqlResult.columns.map((c) => (
                                <th
                                  key={c}
                                  className="border border-light-outline-subtle bg-light-surface-subtle px-3 py-1.5 font-label text-label-sm text-light-on-surface"
                                >
                                  {c}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {sqlResult.rows.map((row, i) => (
                              <tr key={i}>
                                {row.map((cell, j) => (
                                  <td
                                    key={j}
                                    className="border border-light-outline-subtle px-3 py-1.5 font-mono text-mono-sm text-light-on-surface-muted"
                                  >
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

              {codeResult && (
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between">
                    <CardTitle>Execution output</CardTitle>
                    <div className="flex items-center gap-2">
                      {codeResult.tests_total > 0 && (
                        <Badge variant={codeResult.passed ? "success" : "warning"}>
                          {codeResult.tests_passed}/{codeResult.tests_total} tests
                        </Badge>
                      )}
                      <Badge variant={STATUS_TONE[codeResult.status] ?? "neutral"}>{codeResult.status}</Badge>
                      <span className="font-body text-body-sm text-light-on-surface-subtle tabular-nums">
                        {codeResult.execution_time.toFixed(3)}s
                      </span>
                    </div>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    {codeResult.compile_output && (
                      <div>
                        <span className="font-label text-label-sm text-light-error uppercase">
                          Compilation output
                        </span>
                        <Mono className="border-light-error-container">{codeResult.compile_output}</Mono>
                      </div>
                    )}
                    {codeResult.test_results.length > 0 && (
                      <div className="flex flex-col divide-y divide-light-outline-subtle">
                        {codeResult.test_results.map((t, i) => (
                          <div key={i} className="py-2 flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5 font-label text-label-md text-light-on-surface">
                                {t.passed ? (
                                  <CheckCircle2 className="h-3.5 w-3.5 text-light-tertiary" />
                                ) : (
                                  <XCircle className="h-3.5 w-3.5 text-light-error" />
                                )}
                                {t.name}
                              </span>
                              {!t.passed && (
                                <div className="mt-1 grid grid-cols-1 gap-2 sm:grid-cols-2">
                                  <div>
                                    <span className="font-label text-label-sm text-light-on-surface-subtle">
                                      expected
                                    </span>
                                    <Mono>{t.expected_stdout}</Mono>
                                  </div>
                                  <div>
                                    <span className="font-label text-label-sm text-light-on-surface-subtle">
                                      actual
                                    </span>
                                    <Mono>{t.actual_stdout || t.stderr}</Mono>
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {(codeResult.stdout || codeResult.stderr) && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {codeResult.stdout && (
                          <div>
                            <span className="font-label text-label-sm text-light-on-surface-subtle uppercase">
                              stdout
                            </span>
                            <Mono>{codeResult.stdout}</Mono>
                          </div>
                        )}
                        {codeResult.stderr && (
                          <div>
                            <span className="font-label text-label-sm text-light-error uppercase">stderr</span>
                            <Mono className="border-light-error-container">{codeResult.stderr}</Mono>
                          </div>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
