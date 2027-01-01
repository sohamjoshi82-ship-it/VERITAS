"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Database,
  Plus,
  Trash2,
} from "lucide-react";
import { api } from "@/lib/api";
import type {
  Assessment,
  AssessmentKind,
  AssessmentQuestion,
  LanguageInfo,
  QuestionSubmissionType,
  RubricCriterion,
  SqlQuestionConfig,
  SqlTableSpec,
} from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface AssessmentFormPayload {
  title: string;
  description: string;
  instructions: string;
  requirements: string;
  assessment_type: AssessmentKind;
  allowed_languages: string[];
  duration_minutes: number | null;
  questions: AssessmentQuestion[];
  rubric_criteria: RubricCriterion[];
  deadline: string | null;
}

const KIND_OPTIONS: { value: AssessmentKind; label: string; help: string }[] = [
  { value: "programming", label: "Programming", help: "Code questions only" },
  { value: "sql", label: "SQL", help: "Database query questions only" },
  { value: "theory", label: "Theory", help: "Written responses only" },
  { value: "mixed", label: "Mixed", help: "Combine code, SQL and theory" },
];

const SUBMISSION_LABEL: Record<QuestionSubmissionType, string> = {
  code: "Code",
  sql: "SQL query",
  theory: "Written response",
};

const DEFAULT_RUBRIC: RubricCriterion[] = [
  {
    name: "Algorithmic Logic & Correctness",
    description: "Demonstrates accurate control flow, edge cases, and base cases.",
    weight: 35,
  },
  {
    name: "Design & Reasoning",
    description: "Explains chosen approach and time/space trade-offs.",
    weight: 35,
  },
  {
    name: "Practical Execution",
    description: "Passes the configured test cases / query checks in the sandbox.",
    weight: 30,
  },
];

function forcedType(kind: AssessmentKind): QuestionSubmissionType | null {
  if (kind === "programming") return "code";
  if (kind === "sql") return "sql";
  if (kind === "theory") return "theory";
  return null;
}

function newId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${rand}`;
}

function emptySql(): SqlQuestionConfig {
  return {
    tables: [],
    schema_sql: "",
    sample_data_sql: "",
    expected_columns: [],
    expected_rows: [],
    allowed_keywords: [],
  };
}

function emptyQuestion(
  kind: AssessmentKind,
  index: number,
  inheritLanguages: string[]
): AssessmentQuestion {
  const type = forcedType(kind) ?? "code";
  return {
    id: newId("q"),
    title: `Question ${index + 1}`,
    statement: "",
    submission_type: type,
    marks: 10,
    allowed_languages: type === "code" ? inheritLanguages : [],
    input_format: "",
    output_format: "",
    constraints: "",
    samples: [],
    test_cases: [],
    sql: type === "sql" ? emptySql() : null,
    expected_answer_notes: "",
    time_limit_seconds: null,
  };
}

function rowsToText(rows: string[][]): string {
  return (rows || []).map((row) => row.join(" | ")).join("\n");
}

function textToRows(text: string): string[][] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.split("|").map((cell) => cell.trim()));
}

export function AssessmentForm({
  initial,
  submitLabel,
  onSubmit,
}: {
  initial?: Assessment | null;
  submitLabel: string;
  onSubmit: (payload: AssessmentFormPayload) => Promise<void>;
}) {
  const [languages, setLanguages] = useState<LanguageInfo[]>([]);
  const [kind, setKind] = useState<AssessmentKind>(initial?.assessment_type ?? "programming");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [instructions, setInstructions] = useState(initial?.instructions ?? "");
  const [requirements, setRequirements] = useState(initial?.requirements ?? "");
  const [allowedLanguages, setAllowedLanguages] = useState<string[]>(
    initial?.allowed_languages?.length ? initial.allowed_languages : ["python"]
  );
  const [durationMinutes, setDurationMinutes] = useState<string>(
    initial?.duration_minutes ? String(initial.duration_minutes) : ""
  );
  const [deadline, setDeadline] = useState(
    initial?.deadline ? new Date(initial.deadline).toISOString().slice(0, 16) : ""
  );
  const [criteria, setCriteria] = useState<RubricCriterion[]>(
    initial?.rubric_criteria?.length ? initial.rubric_criteria : DEFAULT_RUBRIC
  );
  const [questions, setQuestions] = useState<AssessmentQuestion[]>(
    initial?.questions ?? []
  );
  const [expanded, setExpanded] = useState<string | null>(
    initial?.questions?.[0]?.id ?? null
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listLanguages({ include_unavailable: true })
      .then((langs) => {
        if (!cancelled) setLanguages(langs);
      })
      .catch(() => {
        /* language catalog is advisory; authoring still works without it */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const codeLanguages = useMemo(
    () => languages.filter((l) => l.kind !== "sql"),
    [languages]
  );
  const totalWeight = criteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);
  const totalMarks = questions.reduce((sum, q) => sum + (Number(q.marks) || 0), 0);

  const applyKind = (next: AssessmentKind) => {
    setKind(next);
    const forced = forcedType(next);
    if (forced) {
      setQuestions((prev) =>
        prev.map((q) => ({
          ...q,
          submission_type: forced,
          sql:
            forced === "sql"
              ? q.sql ?? emptySql()
              : null,
        }))
      );
    }
  };

  const toggleLanguage = (langId: string) => {
    setAllowedLanguages((prev) =>
      prev.includes(langId) ? prev.filter((l) => l !== langId) : [...prev, langId]
    );
  };

  const addQuestion = () => {
    const q = emptyQuestion(kind, questions.length, allowedLanguages);
    setQuestions((prev) => [...prev, q]);
    setExpanded(q.id);
  };

  const removeQuestion = (id: string) => {
    setQuestions((prev) => prev.filter((q) => q.id !== id));
  };

  const updateQuestion = (id: string, patch: Partial<AssessmentQuestion>) => {
    setQuestions((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const updateSql = (id: string, patch: Partial<SqlQuestionConfig>) => {
    setQuestions((prev) =>
      prev.map((q) =>
        q.id === id ? { ...q, sql: { ...(q.sql ?? emptySql()), ...patch } } : q
      )
    );
  };

  // --- rubric editing ------------------------------------------------------
  const addCriterion = () => {
    if (criteria.length >= 5) return;
    setCriteria([...criteria, { name: "", description: "", weight: 20 }]);
  };
  const removeCriterion = (idx: number) => {
    if (criteria.length <= 3) return;
    setCriteria(criteria.filter((_, i) => i !== idx));
  };
  const updateCriterion = (idx: number, field: keyof RubricCriterion, value: string | number) => {
    setCriteria(criteria.map((c, i) => (i === idx ? { ...c, [field]: value } : c)));
  };

  const validate = (): string | null => {
    if (title.trim().length < 3) return "Title must be at least 3 characters.";
    if (description.trim().length < 10) return "Description must be at least 10 characters.";
    if (criteria.length < 3 || criteria.length > 5)
      return "Please define between 3 and 5 rubric criteria.";
    if (criteria.some((c) => !c.name.trim() || !c.description.trim()))
      return "Every rubric criterion must have a name and description.";
    if (criteria.some((c) => !(Number(c.weight) > 0)))
      return "Each rubric criterion must have a weight greater than 0.";
    if (totalWeight !== 100) return `Rubric weights must total exactly 100%. Currently ${totalWeight}%.`;
    if (kind !== "theory" && kind !== "sql" && allowedLanguages.length === 0)
      return "Select at least one permitted programming language.";
    for (const q of questions) {
      if (!q.title.trim()) return "Every question needs a title.";
      if (!q.statement.trim()) return `Question "${q.title}" needs a problem statement.`;
      if (!(Number(q.marks) > 0)) return `Question "${q.title}" needs marks greater than 0.`;
      if (q.submission_type === "code" && q.allowed_languages.length === 0 && allowedLanguages.length === 0)
        return `Question "${q.title}" has no permitted language (inherit or pick at least one).`;
      if (q.submission_type === "sql") {
        if (!q.sql || !(q.sql.schema_sql.trim() || q.sql.sample_data_sql.trim()))
          return `SQL question "${q.title}" needs a schema or sample data script.`;
      }
    }
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setSubmitting(true);
    try {
      await onSubmit({
        title: title.trim(),
        description: description.trim(),
        instructions: instructions.trim(),
        requirements: requirements.trim(),
        assessment_type: kind,
        allowed_languages: kind === "sql" ? [] : allowedLanguages,
        duration_minutes: durationMinutes ? Number(durationMinutes) : null,
        questions,
        rubric_criteria: criteria,
        deadline: deadline ? new Date(deadline).toISOString() : null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save assessment");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {error && (
        <div className="flex items-center gap-2 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Assessment Details</CardTitle>
          <CardDescription>
            Metadata, assessment type and delivery settings
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <label className="font-label text-label-md text-light-on-surface-muted">Title</label>
            <Input
              required
              minLength={3}
              placeholder="e.g., CS202: Graph Traversal & Shortest Paths"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <label className="font-label text-label-md text-light-on-surface-muted">
              Description
            </label>
            <Textarea
              required
              minLength={10}
              placeholder="Describe the assignment goals and what students should submit..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <label className="font-label text-label-md text-light-on-surface-muted">
              Assessment Type
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {KIND_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => applyKind(opt.value)}
                  className={cn(
                    "flex flex-col gap-0.5 rounded border px-3 py-2 text-left transition-colors",
                    kind === opt.value
                      ? "border-light-primary bg-primary-tint"
                      : "border-light-outline-subtle bg-light-surface hover:bg-light-surface-subtle"
                  )}
                >
                  <span className="font-label text-label-md text-light-on-surface">
                    {opt.label}
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-subtle">
                    {opt.help}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {kind !== "theory" && kind !== "sql" && (
            <div className="space-y-2">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Permitted Programming Languages
              </label>
              <p className="font-body text-body-sm text-light-on-surface-subtle">
                Students may switch between any permitted language. Runtimes marked
                &ldquo;offline&rdquo; are configured here but hidden from students until the
                execution runtime is provisioned.
              </p>
              <div className="flex flex-wrap gap-2">
                {codeLanguages.length === 0 && (
                  <span className="font-body text-body-sm text-light-on-surface-subtle">
                    Loading language catalog…
                  </span>
                )}
                {codeLanguages.map((lang) => {
                  const selected = allowedLanguages.includes(lang.id);
                  return (
                    <button
                      key={lang.id}
                      type="button"
                      onClick={() => toggleLanguage(lang.id)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-label text-label-md transition-colors",
                        selected
                          ? "border-light-primary bg-primary-tint text-light-primary"
                          : "border-light-outline-subtle bg-light-surface text-light-on-surface-muted hover:text-light-on-surface"
                      )}
                      title={lang.notes || undefined}
                    >
                      {lang.label}
                      {!lang.available && (
                        <span className="text-light-warning">offline</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Duration (minutes, optional)
              </label>
              <Input
                type="number"
                min={1}
                max={1440}
                placeholder="e.g., 90 — blank means untimed"
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
              />
              <p className="font-body text-body-sm text-light-on-surface-subtle">
                The timer starts only when a student clicks &ldquo;Start Assessment&rdquo;.
              </p>
            </div>
            <div className="space-y-1.5">
              <label className="font-label text-label-md text-light-on-surface-muted">
                Submission Deadline (optional)
              </label>
              <Input
                type="datetime-local"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
              />
              <p className="font-body text-body-sm text-light-on-surface-subtle">
                No new attempts are allowed after this time.
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="font-label text-label-md text-light-on-surface-muted">
              Instructions (Markdown supported)
            </label>
            <Textarea
              placeholder="Instructions shown on the preview page. Supports Markdown, tables, code blocks and $math$."
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              className="min-h-[120px]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="font-label text-label-md text-light-on-surface-muted">
              Submission Requirements
            </label>
            <Textarea
              placeholder="e.g., Submit only original work; each question must be answered before submitting."
              value={requirements}
              onChange={(e) => setRequirements(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      {/* Questions */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>
              Questions ({questions.length})
              {questions.length > 0 && (
                <span className="ml-2 font-label text-label-md text-light-on-surface-subtle">
                  {totalMarks} marks total
                </span>
              )}
            </CardTitle>
            <CardDescription>
              Each question can define its own submission type, permitted languages and tests.
            </CardDescription>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={addQuestion}>
            <Plus className="h-3.5 w-3.5" />
            Add Question
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {questions.length === 0 && (
            <p className="font-body text-body-sm text-light-on-surface-subtle">
              No questions yet. Add at least one so students get a complete preview and a
              gradable workspace.
            </p>
          )}
          {questions.map((q, idx) => {
            const open = expanded === q.id;
            const allowedTypes: QuestionSubmissionType[] = forcedType(kind)
              ? [forcedType(kind) as QuestionSubmissionType]
              : ["code", "sql", "theory"];
            return (
              <div
                key={q.id}
                className="rounded-md border border-light-outline-subtle bg-light-surface-subtle"
              >
                <div className="flex items-center justify-between gap-3 p-3">
                  <button
                    type="button"
                    onClick={() => setExpanded(open ? null : q.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {open ? (
                      <ChevronUp className="h-4 w-4 shrink-0" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0" />
                    )}
                    <span className="truncate font-title text-title-md text-light-on-surface">
                      {idx + 1}. {q.title || "Untitled question"}
                    </span>
                    <Badge variant="violet">{SUBMISSION_LABEL[q.submission_type]}</Badge>
                    <Badge variant="warning">{q.marks} marks</Badge>
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-light-error hover:text-brand-coral"
                    onClick={() => removeQuestion(q.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>

                {open && (
                  <div className="space-y-4 border-t border-light-outline-subtle p-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
                      <div className="space-y-1 sm:col-span-4">
                        <label className="font-body text-body-sm text-light-on-surface-subtle">
                          Title
                        </label>
                        <Input
                          value={q.title}
                          onChange={(e) =>
                            updateQuestion(q.id, { title: e.target.value })
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="font-body text-body-sm text-light-on-surface-subtle">
                          Type
                        </label>
                        <select
                          value={q.submission_type}
                          disabled={allowedTypes.length === 1}
                          onChange={(e) => {
                            const type = e.target.value as QuestionSubmissionType;
                            updateQuestion(q.id, {
                              submission_type: type,
                              sql: type === "sql" ? q.sql ?? emptySql() : null,
                              allowed_languages:
                                type === "code" ? q.allowed_languages : [],
                            });
                          }}
                          className="h-[42px] w-full rounded border border-light-outline bg-light-surface px-3 font-body text-body-md text-light-on-surface focus:border-brand-indigo focus:outline-none disabled:opacity-60"
                        >
                          {allowedTypes.map((t) => (
                            <option key={t} value={t}>
                              {SUBMISSION_LABEL[t]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="font-body text-body-sm text-light-on-surface-subtle">
                          Marks
                        </label>
                        <Input
                          type="number"
                          min={1}
                          value={q.marks}
                          onChange={(e) =>
                            updateQuestion(q.id, { marks: Number(e.target.value) })
                          }
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="font-body text-body-sm text-light-on-surface-subtle">
                        Problem statement (Markdown supported)
                      </label>
                      <Textarea
                        value={q.statement}
                        onChange={(e) =>
                          updateQuestion(q.id, { statement: e.target.value })
                        }
                        placeholder="Describe the task. Use Markdown, code blocks ($~$), tables and $math$."
                        className="min-h-[140px]"
                      />
                    </div>

                    {q.submission_type === "code" && (
                      <div className="space-y-2">
                        <label className="font-body text-body-sm text-light-on-surface-subtle">
                          Permitted languages for this question
                        </label>
                        <p className="font-body text-body-sm text-light-on-surface-subtle">
                          Leave empty to inherit the assessment-level languages (
                          {allowedLanguages.join(", ") || "none"}).
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {codeLanguages.map((lang) => {
                            const selected = q.allowed_languages.includes(lang.id);
                            return (
                              <button
                                key={lang.id}
                                type="button"
                                onClick={() =>
                                  updateQuestion(q.id, {
                                    allowed_languages: selected
                                      ? q.allowed_languages.filter((l) => l !== lang.id)
                                      : [...q.allowed_languages, lang.id],
                                  })
                                }
                                className={cn(
                                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-label text-label-sm transition-colors",
                                  selected
                                    ? "border-light-primary bg-primary-tint text-light-primary"
                                    : "border-light-outline-subtle bg-light-surface text-light-on-surface-muted"
                                )}
                              >
                                {lang.label}
                                {!lang.available && (
                                  <span className="text-light-warning">offline</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {q.submission_type !== "theory" && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <label className="font-body text-body-sm text-light-on-surface-subtle">
                            Input format
                          </label>
                          <Textarea
                            value={q.input_format}
                            onChange={(e) =>
                              updateQuestion(q.id, { input_format: e.target.value })
                            }
                            className="min-h-[80px]"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="font-body text-body-sm text-light-on-surface-subtle">
                            Output format
                          </label>
                          <Textarea
                            value={q.output_format}
                            onChange={(e) =>
                              updateQuestion(q.id, { output_format: e.target.value })
                            }
                            className="min-h-[80px]"
                          />
                        </div>
                      </div>
                    )}

                    {q.submission_type !== "theory" && (
                      <div className="space-y-1">
                        <label className="font-body text-body-sm text-light-on-surface-subtle">
                          Constraints
                        </label>
                        <Textarea
                          value={q.constraints}
                          onChange={(e) =>
                            updateQuestion(q.id, { constraints: e.target.value })
                          }
                          className="min-h-[70px]"
                        />
                      </div>
                    )}

                    {q.submission_type === "theory" && (
                      <div className="space-y-1">
                        <label className="font-body text-body-sm text-light-on-surface-subtle">
                          Faculty marking guidance (never shown to students)
                        </label>
                        <Textarea
                          value={q.expected_answer_notes ?? ""}
                          onChange={(e) =>
                            updateQuestion(q.id, { expected_answer_notes: e.target.value })
                          }
                        />
                      </div>
                    )}

                    {q.submission_type === "code" && (
                      <>
                        <ChipList
                          label="Sample inputs / outputs (visible to students)"
                          items={q.samples}
                          onAdd={() =>
                            updateQuestion(q.id, {
                              samples: [
                                ...q.samples,
                                { input: "", output: "", explanation: "" },
                              ],
                            })
                          }
                          render={(s, i) => (
                            <div className="flex flex-col gap-2">
                              <div className="flex items-center justify-between">
                                <span className="font-label text-label-sm text-light-on-surface-subtle">
                                  Sample {i + 1}
                                </span>
                                <RemoveBtn
                                  onClick={() =>
                                    updateQuestion(q.id, {
                                      samples: q.samples.filter((_, j) => j !== i),
                                    })
                                  }
                                />
                              </div>
                              <Textarea
                                placeholder="Input"
                                value={s.input}
                                onChange={(e) =>
                                  updateQuestion(q.id, {
                                    samples: q.samples.map((x, j) =>
                                      j === i ? { ...x, input: e.target.value } : x
                                    ),
                                  })
                                }
                              />
                              <Textarea
                                placeholder="Expected output"
                                value={s.output}
                                onChange={(e) =>
                                  updateQuestion(q.id, {
                                    samples: q.samples.map((x, j) =>
                                      j === i ? { ...x, output: e.target.value } : x
                                    ),
                                  })
                                }
                              />
                              <Input
                                placeholder="Explanation (optional)"
                                value={s.explanation}
                                onChange={(e) =>
                                  updateQuestion(q.id, {
                                    samples: q.samples.map((x, j) =>
                                      j === i ? { ...x, explanation: e.target.value } : x
                                    ),
                                  })
                                }
                              />
                            </div>
                          )}
                        />

                        <ChipList
                          label="Test cases"
                          items={q.test_cases}
                          onAdd={() =>
                            updateQuestion(q.id, {
                              test_cases: [
                                ...q.test_cases,
                                {
                                  name: `test ${q.test_cases.length + 1}`,
                                  stdin: "",
                                  expected_stdout: "",
                                  hidden: false,
                                  marks: null,
                                },
                              ],
                            })
                          }
                          render={(t, i) => (
                            <div className="flex flex-col gap-2">
                              <div className="flex items-center justify-between gap-2">
                                <Input
                                  className="h-8"
                                  placeholder="Test name"
                                  value={t.name}
                                  onChange={(e) =>
                                    updateQuestion(q.id, {
                                      test_cases: q.test_cases.map((x, j) =>
                                        j === i ? { ...x, name: e.target.value } : x
                                      ),
                                    })
                                  }
                                />
                                <label className="inline-flex shrink-0 items-center gap-1.5 font-body text-body-sm text-light-on-surface-muted">
                                  <input
                                    type="checkbox"
                                    checked={t.hidden}
                                    onChange={(e) =>
                                      updateQuestion(q.id, {
                                        test_cases: q.test_cases.map((x, j) =>
                                          j === i ? { ...x, hidden: e.target.checked } : x
                                        ),
                                      })
                                    }
                                  />
                                  Hidden
                                </label>
                                <RemoveBtn
                                  onClick={() =>
                                    updateQuestion(q.id, {
                                      test_cases: q.test_cases.filter((_, j) => j !== i),
                                    })
                                  }
                                />
                              </div>
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                <Textarea
                                  placeholder="stdin"
                                  value={t.stdin}
                                  onChange={(e) =>
                                    updateQuestion(q.id, {
                                      test_cases: q.test_cases.map((x, j) =>
                                        j === i ? { ...x, stdin: e.target.value } : x
                                      ),
                                    })
                                  }
                                />
                                <Textarea
                                  placeholder="expected stdout"
                                  value={t.expected_stdout}
                                  onChange={(e) =>
                                    updateQuestion(q.id, {
                                      test_cases: q.test_cases.map((x, j) =>
                                        j === i ? { ...x, expected_stdout: e.target.value } : x
                                      ),
                                    })
                                  }
                                />
                              </div>
                            </div>
                          )}
                        />
                      </>
                    )}

                    {q.submission_type === "sql" && (
                      <SqlConfigEditor
                        config={q.sql ?? emptySql()}
                        onChange={(patch) => updateSql(q.id, patch)}
                      />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* Rubric */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Rubric Criteria ({criteria.length}/5)</CardTitle>
            <CardDescription>
              Define 3 to 5 criteria used to evaluate understanding evidence
            </CardDescription>
            <p
              className={
                totalWeight === 100
                  ? "mt-1 font-label text-label-md text-light-tertiary"
                  : "mt-1 font-label text-label-md text-light-error"
              }
            >
              Total weight: {totalWeight}% {totalWeight === 100 ? "✓" : "(must equal 100%)"}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addCriterion}
            disabled={criteria.length >= 5}
          >
            <Plus className="h-3.5 w-3.5" />
            Add Criterion
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {criteria.map((c, idx) => (
            <div
              key={idx}
              className="space-y-3 rounded-md border border-light-outline-subtle bg-light-surface-subtle p-4"
            >
              <div className="flex items-center justify-between">
                <span className="font-label text-label-md text-light-primary">
                  Criterion {idx + 1}
                </span>
                {criteria.length > 3 && (
                  <RemoveBtn onClick={() => removeCriterion(idx)} />
                )}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div className="space-y-1 sm:col-span-3">
                  <label className="font-body text-body-sm text-light-on-surface-subtle">
                    Criterion Name
                  </label>
                  <Input
                    required
                    value={c.name}
                    onChange={(e) => updateCriterion(idx, "name", e.target.value)}
                    placeholder="e.g., Algorithmic Logic"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-body text-body-sm text-light-on-surface-subtle">
                    Weight (%)
                  </label>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={c.weight ?? 0}
                    onChange={(e) => updateCriterion(idx, "weight", Number(e.target.value))}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="font-body text-body-sm text-light-on-surface-subtle">
                  Evaluation Description
                </label>
                <Input
                  required
                  value={c.description}
                  onChange={(e) => updateCriterion(idx, "description", e.target.value)}
                  placeholder="What evidence supports this criterion?"
                />
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button type="submit" disabled={submitting}>
          {submitting ? "Saving..." : submitLabel}
        </Button>
      </div>
    </form>
  );
}

function RemoveBtn({ onClick }: { onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-7 px-2 text-light-error hover:text-brand-coral"
      onClick={onClick}
    >
      <Trash2 className="h-3.5 w-3.5" />
    </Button>
  );
}

function ChipList<T>({
  label,
  items,
  onAdd,
  render,
}: {
  label: string;
  items: T[];
  onAdd: () => void;
  render: (item: T, index: number) => React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="font-body text-body-sm text-light-on-surface-subtle">{label}</label>
        <Button type="button" variant="outline" size="sm" onClick={onAdd}>
          <Plus className="h-3.5 w-3.5" />
          Add
        </Button>
      </div>
      <div className="flex flex-col gap-3">
        {items.map((item, i) => (
          <div
            key={i}
            className="rounded border border-light-outline-subtle bg-light-surface p-3"
          >
            {render(item, i)}
          </div>
        ))}
      </div>
    </div>
  );
}

function SqlConfigEditor({
  config,
  onChange,
}: {
  config: SqlQuestionConfig;
  onChange: (patch: Partial<SqlQuestionConfig>) => void;
}) {
  const updateTable = (idx: number, patch: Partial<SqlTableSpec>) => {
    onChange({
      tables: config.tables.map((t, i) => (i === idx ? { ...t, ...patch } : t)),
    });
  };

  return (
    <div className="space-y-4 rounded border border-light-outline-subtle bg-light-surface p-3">
      <span className="inline-flex items-center gap-1.5 font-label text-label-md text-light-primary">
        <Database className="h-4 w-4" aria-hidden="true" />
        SQL database configuration
      </span>
      <p className="font-body text-body-sm text-light-on-surface-subtle">
        This schema and sample data are loaded into an isolated, throwaway database for each
        query. Students can read the table descriptions below but never see the answer key.
      </p>

      <div className="space-y-1">
        <label className="font-body text-body-sm text-light-on-surface-subtle">
          Schema (DDL) — executes first
        </label>
        <Textarea
          className="min-h-[120px] font-mono text-mono-sm"
          placeholder="CREATE TABLE students (id INTEGER PRIMARY KEY, name TEXT, dept TEXT);"
          value={config.schema_sql}
          onChange={(e) => onChange({ schema_sql: e.target.value })}
        />
      </div>

      <div className="space-y-1">
        <label className="font-body text-body-sm text-light-on-surface-subtle">
          Sample data (INSERT statements)
        </label>
        <Textarea
          className="min-h-[120px] font-mono text-mono-sm"
          placeholder="INSERT INTO students VALUES (1, 'Ada', 'CS');"
          value={config.sample_data_sql}
          onChange={(e) => onChange({ sample_data_sql: e.target.value })}
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="font-body text-body-sm text-light-on-surface-subtle">
            Table descriptions (shown to students)
          </label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              onChange({
                tables: [
                  ...config.tables,
                  { name: "", description: "", columns: [] },
                ],
              })
            }
          >
            <Plus className="h-3.5 w-3.5" />
            Add table
          </Button>
        </div>
        {config.tables.map((t, i) => (
          <div
            key={i}
            className="flex flex-col gap-2 rounded border border-light-outline-subtle bg-light-surface-subtle p-3"
          >
            <div className="flex items-center gap-2">
              <Input
                className="h-8"
                placeholder="table name"
                value={t.name}
                onChange={(e) => updateTable(i, { name: e.target.value })}
              />
              <Input
                className="h-8"
                placeholder="description"
                value={t.description}
                onChange={(e) => updateTable(i, { description: e.target.value })}
              />
              <RemoveBtn
                onClick={() => onChange({ tables: config.tables.filter((_, j) => j !== i) })}
              />
            </div>
            <div className="flex flex-col gap-2">
              {t.columns.map((c, ci) => (
                <div key={ci} className="flex items-center gap-2">
                  <Input
                    className="h-8"
                    placeholder="column"
                    value={c.name}
                    onChange={(e) =>
                      updateTable(i, {
                        columns: t.columns.map((x, j) =>
                          j === ci ? { ...x, name: e.target.value } : x
                        ),
                      })
                    }
                  />
                  <Input
                    className="h-8"
                    placeholder="type"
                    value={c.type}
                    onChange={(e) =>
                      updateTable(i, {
                        columns: t.columns.map((x, j) =>
                          j === ci ? { ...x, type: e.target.value } : x
                        ),
                      })
                    }
                  />
                  <Input
                    className="h-8"
                    placeholder="notes"
                    value={c.description}
                    onChange={(e) =>
                      updateTable(i, {
                        columns: t.columns.map((x, j) =>
                          j === ci ? { ...x, description: e.target.value } : x
                        ),
                      })
                    }
                  />
                  <RemoveBtn
                    onClick={() =>
                      updateTable(i, { columns: t.columns.filter((_, j) => j !== ci) })
                    }
                  />
                </div>
              ))}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="self-start"
                onClick={() =>
                  updateTable(i, {
                    columns: [
                      ...t.columns,
                      { name: "", type: "TEXT", description: "" },
                    ],
                  })
                }
              >
                <Plus className="h-3.5 w-3.5" />
                Add column
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label className="font-body text-body-sm text-light-on-surface-subtle">
            Expected columns (answer key, comma-separated)
          </label>
          <Input
            value={config.expected_columns.join(", ")}
            placeholder="name, dept"
            onChange={(e) =>
              onChange({
                expected_columns: e.target.value
                  .split(",")
                  .map((v) => v.trim())
                  .filter(Boolean),
              })
            }
          />
        </div>
        <div className="space-y-1">
          <label className="font-body text-body-sm text-light-on-surface-subtle">
            Allowed keywords (optional, comma-separated)
          </label>
          <Input
            value={config.allowed_keywords.join(", ")}
            placeholder="SELECT, JOIN, GROUP BY"
            onChange={(e) =>
              onChange({
                allowed_keywords: e.target.value
                  .split(",")
                  .map((v) => v.trim())
                  .filter(Boolean),
              })
            }
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="font-body text-body-sm text-light-on-surface-subtle">
          Expected rows (answer key) — one row per line, cells separated by &ldquo;|&rdquo;
        </label>
        <Textarea
          className="min-h-[100px] font-mono text-mono-sm"
          placeholder={"Ada | CS\nAlan | Maths"}
          value={rowsToText(config.expected_rows)}
          onChange={(e) => onChange({ expected_rows: textToRows(e.target.value) })}
        />
      </div>
    </div>
  );
}
