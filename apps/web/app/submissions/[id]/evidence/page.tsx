"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { CriterionStatus, EvidenceReport } from "@/lib/types";
import { useAuth } from "@/components/auth-context";
import { SubmissionNav } from "@/components/submission-nav";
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

/**
 * Student/faculty-safe label for the engine that produced an AI recommendation.
 * Raw provider diagnostics are never shown here.
 */
function evaluationSourceLabel(source?: string | null): string {
  switch (source) {
    case "llm_enhanced":
      return "Enhanced reasoning";
    case "demo_cache":
      return "Offline sample";
    case "rule_based":
    default:
      return "Rule-based engine";
  }
}

/** Collapses server/provider diagnostics into a safe, user-facing message. */
function friendlyError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status >= 500) return fallback;
    return err.message;
  }
  return fallback;
}

/** Splits a multi-line textarea into trimmed, non-empty feedback items. */
function splitLines(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export default function EvidenceReportPage() {
  const params = useParams<{ id: string }>();
  const submissionId = params.id;
  const { isPrivileged } = useAuth();

  const [report, setReport] = useState<EvidenceReport | null>(null);
  const [reviewerNote, setReviewerNote] = useState("");
  const [strengthsText, setStrengthsText] = useState("");
  const [improvementsText, setImprovementsText] = useState("");
  const [overrides, setOverrides] = useState<
    Record<string, { status: CriterionStatus; reason: string; enabled: boolean }>
  >({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const ev = await api.getEvidence(submissionId);
      setReport(ev);
      setReviewerNote(ev.faculty_decision.reviewer_note || "");
      setStrengthsText((ev.faculty_decision.strengths || []).join("\n"));
      setImprovementsText((ev.faculty_decision.improvements || []).join("\n"));
      const initOverrides: Record<
        string,
        { status: CriterionStatus; reason: string; enabled: boolean }
      > = {};
      for (const r of ev.rubric_results) {
        initOverrides[r.criterion_name] = {
          status: r.faculty_override_status || r.status,
          reason: r.faculty_override_reason || "",
          enabled: Boolean(r.faculty_override_status),
        };
      }
      setOverrides(initOverrides);
    } catch (err) {
      setError(friendlyError(err, "Failed to load the evidence report."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [submissionId]);

  const handleRegenerate = async () => {
    setLoading(true);
    setError(null);
    try {
      await api.regenerateEvidence(submissionId);
      await load();
    } catch (err) {
      setError(friendlyError(err, "Failed to regenerate the evidence report."));
      setLoading(false);
    }
  };

  const handleReview = async (
    decision: "approved" | "overridden" | "needs_followup"
  ) => {
    if (!report) return;
    setSaving(true);
    setError(null);

    const criterionOverrides = Object.entries(overrides)
      .filter(([, val]) => val.enabled && val.reason.trim().length >= 3)
      .map(([name, val]) => ({
        criterion_name: name,
        override_status: val.status,
        override_reason: val.reason.trim(),
      }));

    try {
      const updated = await api.reviewEvidence(submissionId, {
        overall_decision: decision,
        reviewer_note: reviewerNote,
        strengths: splitLines(strengthsText),
        improvements: splitLines(improvementsText),
        criterion_overrides: criterionOverrides,
      });
      setReport(updated);
      setStrengthsText((updated.faculty_decision.strengths || []).join("\n"));
      setImprovementsText((updated.faculty_decision.improvements || []).join("\n"));
    } catch (err) {
      setError(friendlyError(err, "Failed to save the faculty review."));
    } finally {
      setSaving(false);
    }
  };

  const statusBadgeVariant = (status: CriterionStatus) => {
    if (status === "Supported") return "success";
    if (status === "Partial") return "warning";
    return "danger";
  };

  if (loading && !report) {
    return (
      <div className="font-body text-body-sm text-light-on-surface-subtle">
        Generating evidence report...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SubmissionNav submissionId={submissionId} />

      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Evidence-Based Rubric Report
          </h1>
          <p className="font-body text-body-md text-light-on-surface-subtle mt-1">
            {report?.assessment_title} &bull; {report?.student_identifier} (
            {report?.original_filename})
          </p>
        </div>
        <div className="flex items-center gap-2">
          {report && (
            <Badge
              variant={report.llm_source === "rule_based" ? "success" : "violet"}
            >
              {report.llm_source === "rule_based"
                ? "Core Engine"
                : report.llm_source === "demo_cache"
                ? "Offline Sample"
                : "Enhanced"}
            </Badge>
          )}
          {isPrivileged && (
            <Button variant="outline" size="sm" onClick={handleRegenerate} disabled={loading}>
              <RefreshCw className="h-3.5 w-3.5" />
              Regenerate Evidence
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {report && (
        <>
          {/* Overall Summary & Faculty Decision Banner */}
          <Card className="border-light-secondary-container">
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Overall Evidence Summary</CardTitle>
                <Badge
                  variant={
                    report.faculty_decision.overall_decision === "approved"
                      ? "success"
                      : report.faculty_decision.overall_decision === "overridden"
                      ? "violet"
                      : report.faculty_decision.overall_decision === "needs_followup"
                      ? "warning"
                      : "neutral"
                  }
                >
                  Faculty Status: {report.faculty_decision.overall_decision}
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              <p className="font-body text-body-md leading-relaxed text-light-on-surface">
                {report.overall_summary}
              </p>
            </CardContent>
          </Card>

          {/* Faculty feedback — structured, student-facing strengths & improvements */}
          {(report.faculty_decision.strengths?.length ||
            report.faculty_decision.improvements?.length ||
            report.faculty_decision.reviewer_note) && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle>Faculty Feedback</CardTitle>
                <CardDescription>
                  Structured comments recorded by your reviewer.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 font-body text-body-sm md:grid-cols-2">
                <div className="space-y-1">
                  <div className="font-label text-label-md text-light-tertiary">Strengths</div>
                  {report.faculty_decision.strengths?.length ? (
                    <ul className="list-inside list-disc space-y-1 text-light-on-surface-muted">
                      {report.faculty_decision.strengths.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-light-on-surface-subtle">None recorded.</p>
                  )}
                </div>
                <div className="space-y-1">
                  <div className="font-label text-label-md text-light-warning">
                    Areas to Improve
                  </div>
                  {report.faculty_decision.improvements?.length ? (
                    <ul className="list-inside list-disc space-y-1 text-light-on-surface-muted">
                      {report.faculty_decision.improvements.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-light-on-surface-subtle">None recorded.</p>
                  )}
                </div>
                {report.faculty_decision.reviewer_note && (
                  <div className="space-y-1 md:col-span-2">
                    <div className="font-label text-label-md text-light-on-surface-muted">
                      Reviewer Note
                    </div>
                    <p className="text-light-on-surface-muted">
                      {report.faculty_decision.reviewer_note}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Provisional mark: rubric-derived, reduced by the proctoring penalty */}
          {typeof report.provisional_mark === "number" && (
            <Card
              className={
                report.proctoring_suspended ? "border-light-error-container" : undefined
              }
            >
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>Provisional Mark</CardTitle>
                  {report.proctoring_suspended && (
                    <Badge variant="danger">
                      Suspended — proctoring threshold reached
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-2 font-body text-body-sm">
                <div className="flex items-end gap-2">
                  <span className="font-headline text-headline-lg text-light-on-surface">
                    {report.provisional_mark}
                  </span>
                  <span className="pb-1 text-light-on-surface-subtle">/ 100</span>
                </div>
                <p className="text-light-on-surface-muted">
                  Provisional only — computed from the rubric statuses and reduced by 5
                  marks for each proctoring violation. Faculty confirmation is required
                  before this mark is final.
                </p>
                {(report.proctoring_penalty ?? 0) > 0 && (
                  <p className="text-light-warning">
                    &minus;{report.proctoring_penalty} marks deducted for{" "}
                    {report.proctoring_violation_count} proctoring violation
                    {report.proctoring_violation_count === 1 ? "" : "s"}.
                  </p>
                )}

                {report.mark_breakdown && (
                  <div className="space-y-2 border-t border-light-outline-subtle pt-3">
                    <div className="font-label text-label-md text-light-on-surface-muted">
                      How this mark is calculated
                    </div>
                    <p className="font-mono text-mono-sm text-light-on-surface-subtle">
                      {report.mark_breakdown.formula}
                    </p>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-light-outline-subtle">
                            <th scope="col" className="py-1.5 pr-3 font-label text-label-sm text-light-on-surface-muted">
                              Criterion
                            </th>
                            <th scope="col" className="py-1.5 pr-3 font-label text-label-sm text-light-on-surface-muted">
                              Status
                            </th>
                            <th scope="col" className="py-1.5 pr-3 font-label text-label-sm text-light-on-surface-muted text-right">
                              Weight
                            </th>
                            <th scope="col" className="py-1.5 pr-3 font-label text-label-sm text-light-on-surface-muted text-right">
                              Factor
                            </th>
                            <th scope="col" className="py-1.5 font-label text-label-sm text-light-on-surface-muted text-right">
                              Contribution
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-light-outline-subtle">
                          {report.mark_breakdown.criteria.map((c) => {
                            const excluded = c.counts_toward_mark === false;
                            return (
                              <tr key={c.criterion_name}>
                                <td className="py-1.5 pr-3 font-body text-body-sm text-light-on-surface">
                                  {c.criterion_name}
                                  {excluded && (
                                    <span className="ml-1 font-label text-label-sm text-light-on-surface-muted">
                                      (excluded)
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 pr-3 font-body text-body-sm text-light-on-surface-muted">
                                  {c.status}
                                </td>
                                <td className="py-1.5 pr-3 font-mono text-mono-sm text-light-on-surface-muted tabular-nums text-right">
                                  {c.weight}
                                </td>
                                <td className="py-1.5 pr-3 font-mono text-mono-sm text-light-on-surface-muted tabular-nums text-right">
                                  {excluded ? "\u2014" : c.status_factor}
                                </td>
                                <td className="py-1.5 font-mono text-mono-sm text-light-on-surface tabular-nums text-right">
                                  {excluded ? "\u2014" : c.contribution}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-light-outline-subtle">
                            <td colSpan={4} className="py-1.5 pr-3 font-body text-body-sm text-light-on-surface-muted text-right">
                              Weighted base
                            </td>
                            <td className="py-1.5 font-mono text-mono-sm text-light-on-surface tabular-nums text-right">
                              {report.mark_breakdown.base_mark}
                            </td>
                          </tr>
                          {report.mark_breakdown.proctoring_penalty > 0 && (
                            <tr>
                              <td colSpan={4} className="py-1.5 pr-3 font-body text-body-sm text-light-warning text-right">
                                Proctoring penalty
                              </td>
                              <td className="py-1.5 font-mono text-mono-sm text-light-warning tabular-nums text-right">
                                &minus;{report.mark_breakdown.proctoring_penalty}
                              </td>
                            </tr>
                          )}
                          <tr>
                            <td colSpan={4} className="py-1.5 pr-3 font-label text-label-md text-light-on-surface text-right">
                              Final provisional mark
                            </td>
                            <td className="py-1.5 font-mono text-mono-sm text-light-on-surface tabular-nums text-right font-semibold">
                              {report.mark_breakdown.final_mark}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                    <p className="font-body text-body-sm text-light-on-surface-subtle">
                      {report.mark_breakdown.note}
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Proctoring violations (focus/tab-switch during proctored surfaces) */}
          {(report.proctoring_violation_count ?? 0) > 0 && (
            <Card className="border-light-warning-container bg-light-warning-container/40">
              <CardContent className="flex items-start gap-3 p-4">
                <ShieldAlert className="h-5 w-5 shrink-0 text-light-warning" />
                <div className="space-y-1 font-body text-body-sm text-light-on-warning-container">
                  <div className="font-title text-title-md">
                    Proctoring: {report.proctoring_violation_count} focus/tab-switch
                    violation{report.proctoring_violation_count === 1 ? "" : "s"} recorded
                    {report.proctoring_suspended
                      ? " — submission suspended"
                      : report.proctoring_flagged
                      ? " — flagged for review"
                      : ""}
                  </div>
                  <p>
                    The student left a proctored window (AI Viva, Practical Task, or
                    Submission) while this work was in progress. A browser cannot fully
                    block window switching, so these events are logged for your review.
                  </p>
                  {report.proctoring_events && report.proctoring_events.length > 0 && (
                    <ul className="list-inside list-disc space-y-0.5 pt-1">
                      {report.proctoring_events.map((e, i) => (
                        <li key={i}>
                          {e.context || "Session"} —{" "}
                          {new Date(e.occurred_at).toLocaleString()}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Criterion-by-Criterion Evidence */}
          <div className="space-y-4">
            {report.rubric_results.map((item) => {
              const ov = overrides[item.criterion_name];
              return (
                <Card key={item.criterion_name}>
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle>{item.criterion_name}</CardTitle>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={statusBadgeVariant(item.status)}>
                          AI Recommendation: {item.status}
                        </Badge>
                        <Badge variant="neutral">
                          {evaluationSourceLabel(item.evaluation_source)}
                        </Badge>
                        {typeof item.confidence === "number" && item.confidence > 0 && (
                          <Badge variant="neutral">
                            Confidence: {Math.round(item.confidence * 100)}%
                          </Badge>
                        )}
                        {item.faculty_override_status && (
                          <Badge variant="violet">
                            Faculty Override: {item.faculty_override_status}
                          </Badge>
                        )}
                      </div>
                    </div>
                    <CardDescription>{item.explanation}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4 font-body text-body-sm">
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                      <div className="space-y-1 rounded-md border border-light-outline-subtle bg-light-surface-subtle p-3">
                        <div className="font-label text-label-md text-light-secondary">
                          Code Evidence
                        </div>
                        <ul className="list-inside list-disc space-y-1 text-light-on-surface-muted">
                          {item.supporting_code_evidence.map((e, i) => (
                            <li key={i}>{e}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="space-y-1 rounded-md border border-light-outline-subtle bg-light-surface-subtle p-3">
                        <div className="font-label text-label-md text-light-primary">
                          Viva Evidence
                        </div>
                        <ul className="list-inside list-disc space-y-1 text-light-on-surface-muted">
                          {item.supporting_viva_evidence.map((e, i) => (
                            <li key={i}>{e}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="space-y-1 rounded-md border border-light-outline-subtle bg-light-surface-subtle p-3">
                        <div className="font-label text-label-md text-light-tertiary">
                          Practical Execution Evidence
                        </div>
                        <p className="text-light-on-surface-muted">
                          {item.practical_execution_evidence}
                        </p>
                        {item.confidence_limitations !== "None" && (
                          <p className="pt-1 text-light-warning">
                            Limitation: {item.confidence_limitations}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Faculty Override Control per Criterion (faculty/admin only) */}
                    {isPrivileged && ov && (
                      <div className="space-y-2 border-t border-light-outline-subtle pt-2">
                        <label className="inline-flex cursor-pointer items-center gap-2 text-light-on-surface-muted">
                          <input
                            type="checkbox"
                            className="h-4 w-4 rounded border-light-outline text-light-primary focus:ring-primary-border"
                            checked={ov.enabled}
                            onChange={(e) =>
                              setOverrides({
                                ...overrides,
                                [item.criterion_name]: {
                                  ...ov,
                                  enabled: e.target.checked,
                                },
                              })
                            }
                          />
                          <span>Override this criterion status</span>
                        </label>
                        {ov.enabled && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            <select
                              value={ov.status}
                              onChange={(e) =>
                                setOverrides({
                                  ...overrides,
                                  [item.criterion_name]: {
                                    ...ov,
                                    status: e.target.value as CriterionStatus,
                                  },
                                })
                              }
                              className="h-10 rounded border border-light-outline bg-light-surface px-2 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo focus:ring-2 focus:ring-primary-border"
                            >
                              <option value="Supported">Supported</option>
                              <option value="Partial">Partial</option>
                              <option value="Needs review">Needs review</option>
                            </select>
                            <Input
                              className="sm:col-span-2"
                              placeholder="Required: Reason for faculty override..."
                              value={ov.reason}
                              onChange={(e) =>
                                setOverrides({
                                  ...overrides,
                                  [item.criterion_name]: {
                                    ...ov,
                                    reason: e.target.value,
                                  },
                                })
                              }
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Faculty Approval & Override Panel (faculty/admin only) */}
          {isPrivileged && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-light-secondary" />
                  Faculty Review &amp; Final Decision
                </CardTitle>
                <CardDescription>
                  AI recommendations remain separate from your recorded faculty decision.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="font-label text-label-md text-light-on-surface-muted">
                      Strengths (one per line)
                    </label>
                    <Textarea
                      value={strengthsText}
                      onChange={(e) => setStrengthsText(e.target.value)}
                      placeholder={"Clear control-flow reasoning\nCorrect handling of edge cases"}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="font-label text-label-md text-light-on-surface-muted">
                      Areas to Improve (one per line)
                    </label>
                    <Textarea
                      value={improvementsText}
                      onChange={(e) => setImprovementsText(e.target.value)}
                      placeholder={"Explain the time complexity\nGuard against None inputs"}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="font-label text-label-md text-light-on-surface-muted">
                    Reviewer Note
                  </label>
                  <Textarea
                    value={reviewerNote}
                    onChange={(e) => setReviewerNote(e.target.value)}
                    placeholder="Optional overall faculty notes for this verification..."
                  />
                </div>
                <div className="flex flex-wrap gap-3">
                  <Button onClick={() => handleReview("approved")} disabled={saving}>
                    <CheckCircle2 className="h-4 w-4" />
                    Approve Assessment
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => handleReview("overridden")}
                    disabled={saving}
                  >
                    Save Criterion Overrides
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => handleReview("needs_followup")}
                    disabled={saving}
                  >
                    Flag for Follow-up
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
