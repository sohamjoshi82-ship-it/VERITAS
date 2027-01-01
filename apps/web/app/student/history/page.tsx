"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertCircle, Loader2, MessageSquareQuote } from "lucide-react";
import { api } from "@/lib/api";
import type { AssessmentActivityItem, StudentPerformance } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const statusVariant = (status?: string | null) => {
  if (status === "approved") return "success" as const;
  if (status === "overridden") return "violet" as const;
  if (status === "needs_followup") return "warning" as const;
  return "neutral" as const;
};

function StatusCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-label text-label-sm text-light-on-surface-subtle uppercase tracking-wide">
        {label}
      </span>
      <span className="font-body text-body-sm text-light-on-surface-muted">{value || "—"}</span>
    </div>
  );
}

function HistoryCard({ item }: { item: AssessmentActivityItem }) {
  return (
    <article className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
      <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-gutter-sm">
        <div className="flex flex-col gap-1 min-w-0">
          <h3 className="font-title text-title-lg text-light-on-surface truncate">
            {item.assessment_title || item.original_filename || "Assessment"}
          </h3>
          <span className="font-body text-body-sm text-light-on-surface-subtle">
            {item.original_filename} • submitted {new Date(item.submitted_at).toLocaleString()}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {item.provisional_mark != null && (
            <span className="font-mono text-mono-md text-light-on-surface tabular-nums">
              {item.provisional_mark}/100
            </span>
          )}
          <Badge variant={statusVariant(item.evidence_status)}>
            {item.evidence_status?.replace(/_/g, " ") || "pending"}
          </Badge>
        </div>
      </header>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-gutter-md">
        <StatusCell label="Analysis" value={item.analysis_status} />
        <StatusCell label="Viva" value={item.viva_status?.replace(/_/g, " ")} />
        <StatusCell label="Practical" value={item.practical_status?.replace(/_/g, " ")} />
        <StatusCell
          label="Verification"
          value={item.reviewed ? "Faculty reviewed" : "Awaiting review"}
        />
      </div>

      {item.reviewer_note && (
        <div className="flex items-start gap-3 p-gutter-md rounded bg-primary-tint/50 border border-light-outline-subtle">
          <MessageSquareQuote className="w-4 h-4 text-light-primary shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex flex-col gap-0.5">
            <span className="font-label text-label-sm text-light-on-surface-muted">Faculty feedback</span>
            <span className="font-body text-body-sm text-light-on-surface">{item.reviewer_note}</span>
          </div>
        </div>
      )}

      <footer className="flex flex-wrap items-center gap-2 pt-gutter-sm border-t border-light-outline-subtle">
        <Link href={`/submissions/${item.submission_id}/analysis`}>
          <Button variant="secondary" size="sm">Analysis</Button>
        </Link>
        {item.viva_status !== "not_started" && (
          <Link href={`/submissions/${item.submission_id}/viva`}>
            <Button variant="secondary" size="sm">Review viva</Button>
          </Link>
        )}
        {item.practical_status !== "not_started" && (
          <Link href={`/submissions/${item.submission_id}/practical`}>
            <Button variant="secondary" size="sm">Practical history</Button>
          </Link>
        )}
        {item.evidence_status !== "not_generated" && (
          <Link href={`/submissions/${item.submission_id}/evidence`}>
            <Button size="sm">View result</Button>
          </Link>
        )}
      </footer>
    </article>
  );
}

export default function StudentHistoryPage() {
  const [data, setData] = useState<StudentPerformance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.studentPerformance());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load your assessment history");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const activity = data?.recent_activity ?? [];
  const filtered = useMemo(() => {
    if (statusFilter === "all") return activity;
    return activity.filter((a) => a.evidence_status === statusFilter);
  }, [activity, statusFilter]);

  const filterOptions = useMemo(() => {
    const set = new Set(activity.map((a) => a.evidence_status));
    return ["all", ...Array.from(set)];
  }, [activity]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-light-on-surface-muted font-body text-body-md">
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
        Loading your history…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex flex-col gap-gutter-md">
        <div className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="font-body text-body-sm">{error || "Unable to load history."}</span>
        </div>
        <div>
          <Button variant="secondary" size="sm" onClick={load}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">Assessment History</h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Every submission with its analysis, viva, practical runs, results and faculty feedback.
          </p>
        </div>
        {filterOptions.length > 2 && (
          <label className="flex items-center gap-2 font-label text-label-md text-light-on-surface-muted">
            Status
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded border border-light-outline-subtle bg-light-surface px-2 py-1 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo"
            >
              {filterOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === "all" ? "All" : opt.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-xl text-center shadow-sm">
          <p className="font-body text-body-sm text-light-on-surface-muted">
            {activity.length === 0
              ? "You have not submitted to any assessment yet."
              : "No submissions match this status filter."}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-gutter-lg">
          {filtered.map((item) => (
            <HistoryCard key={item.submission_id} item={item} />
          ))}
        </div>
      )}
    </div>
  );
}
