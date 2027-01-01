"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  AlertCircle,
  BookOpenCheck,
  CheckCircle2,
  ClipboardList,
  Gauge,
  Lightbulb,
  Loader2,
  Target,
  TrendingUp,
} from "lucide-react";
import { api } from "@/lib/api";
import type { ConceptMasteryItem, MasteryLevel, StudentPerformance } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const StudentProgressExperience = dynamic(
  () => import("@/components/student-visualizations").then((module) => module.StudentProgressExperience),
  { ssr: false, loading: () => <div className="h-80 animate-pulse rounded-xl border border-light-outline-subtle bg-light-surface" aria-label="Loading progress visualization" /> }
);
const AssessmentPerformanceChart = dynamic(
  () => import("@/components/student-visualizations").then((module) => module.AssessmentPerformanceChart),
  { ssr: false, loading: () => <div className="h-72 animate-pulse rounded-xl border border-light-outline-subtle bg-light-surface" aria-label="Loading assessment chart" /> }
);

const masteryVariant = (mastery: MasteryLevel) => {
  if (mastery === "Strong") return "success" as const;
  if (mastery === "Developing") return "warning" as const;
  if (mastery === "Needs improvement") return "danger" as const;
  return "neutral" as const;
};

function ConceptTable({ items, emptyLabel }: { items: ConceptMasteryItem[]; emptyLabel: string }) {
  if (items.length === 0) {
    return <p className="font-body text-body-sm text-light-on-surface-muted py-3">{emptyLabel}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
            <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Concept</th>
            <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Mastery</th>
            <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Evidence</th>
            <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Detail</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-light-outline-subtle">
          {items.map((item) => (
            <tr key={item.concept} className="hover:bg-light-surface-subtle/50 transition-colors duration-state-change">
              <td className="px-gutter-lg py-3.5 font-body text-body-md font-medium text-light-on-surface">
                {item.concept}
              </td>
              <td className="px-gutter-lg py-3.5">
                <Badge variant={masteryVariant(item.mastery)}>{item.mastery}</Badge>
              </td>
              <td className="px-gutter-lg py-3.5">
                <span className="font-body text-body-sm text-light-on-surface-muted">
                  {item.evidence_sources.join(" + ") || "—"}
                </span>
              </td>
              <td className="px-gutter-lg py-3.5 font-body text-body-sm text-light-on-surface-subtle">
                {item.detail}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function KpiCard({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: string;
  hint: string;
  icon: React.ReactNode;
}) {
  return (
    <article className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="font-label text-label-md text-light-on-surface-muted">{label}</span>
        {icon}
      </div>
      <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">{value}</span>
      <span className="font-body text-body-sm text-light-on-surface-subtle">{hint}</span>
    </article>
  );
}

export default function StudentPerformancePage() {
  const [data, setData] = useState<StudentPerformance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.studentPerformance());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load your performance data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-light-on-surface-muted font-body text-body-md">
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
        Loading your performance…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex flex-col gap-gutter-md">
        <div className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="font-body text-body-sm">{error || "Unable to load performance data."}</span>
        </div>
        <div>
          <Button variant="secondary" size="sm" onClick={load}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const pct = (value: number) => `${Math.round(value * 100)}%`;

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col gap-1">
        <h1 className="font-headline text-headline-lg text-light-on-surface">Performance</h1>
        <p className="font-body text-body-md text-light-on-surface-muted">
          Calculated from your real viva, practical, and evidence records. Provisional marks await
          faculty confirmation.
        </p>
      </div>

      <StudentProgressExperience
        total={data.total_assessments}
        completed={data.completed_assessments}
        concepts={data.concept_mastery}
      />
      <AssessmentPerformanceChart activity={data.recent_activity} />

      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
        <KpiCard
          label="Published Assessments"
          value={String(data.total_assessments)}
          hint="Available to you"
          icon={<ClipboardList className="w-4 h-4 text-light-on-surface-subtle" aria-hidden="true" />}
        />
        <KpiCard
          label="Started"
          value={String(data.started_assessments)}
          hint="Assessments you submitted to"
          icon={<BookOpenCheck className="w-4 h-4 text-brand-blue" aria-hidden="true" />}
        />
        <KpiCard
          label="Completed"
          value={String(data.completed_assessments)}
          hint="Faculty-approved results"
          icon={<CheckCircle2 className="w-4 h-4 text-light-tertiary" aria-hidden="true" />}
        />
        <KpiCard
          label="Pending"
          value={String(data.pending_assessments)}
          hint="Awaiting completion or sign-off"
          icon={<Target className="w-4 h-4 text-light-warning" aria-hidden="true" />}
        />
      </section>

      <section className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
        <KpiCard
          label="Average Provisional Mark"
          value={data.average_provisional_mark == null ? "—" : `${data.average_provisional_mark}`}
          hint="Rubric-derived, not final"
          icon={<Gauge className="w-4 h-4 text-light-on-surface-subtle" aria-hidden="true" />}
        />
        <KpiCard
          label="Viva Completion"
          value={pct(data.viva_completion_rate)}
          hint="Of started assessments"
          icon={<TrendingUp className="w-4 h-4 text-brand-teal" aria-hidden="true" />}
        />
        <KpiCard
          label="Practical Pass Rate"
          value={pct(data.practical_pass_rate)}
          hint="Validated sandbox runs"
          icon={<CheckCircle2 className="w-4 h-4 text-light-tertiary" aria-hidden="true" />}
        />
      </section>

      <section className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
        <div className="px-gutter-lg py-4 border-b border-light-outline-subtle">
          <h2 className="font-title text-title-lg text-light-on-surface">Concept mastery</h2>
          <p className="font-body text-body-sm text-light-on-surface-subtle">
            Mastery is derived only from viva answers that demonstrated understanding. Concepts that
            were never assessed are marked as insufficient evidence — never as poor performance.
          </p>
        </div>
        <ConceptTable items={data.concept_mastery} emptyLabel="No assessment evidence yet." />
      </section>

      <section className="bg-light-surface border border-light-outline-subtle rounded-md shadow-sm">
        <div className="px-gutter-lg py-4 border-b border-light-outline-subtle">
          <h2 className="font-title text-title-lg text-light-on-surface">Improvement recommendations</h2>
          <p className="font-body text-body-sm text-light-on-surface-subtle">
            Each recommendation is tied to a specific concept and your actual assessment evidence.
          </p>
        </div>
        <div className="p-gutter-lg flex flex-col gap-gutter-md">
          {data.recommendations.length === 0 ? (
            <p className="font-body text-body-sm text-light-on-surface-muted">
              Complete a viva to receive evidence-based recommendations.
            </p>
          ) : (
            data.recommendations.map((rec, idx) => (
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
                        rec.focus === "strength"
                          ? "success"
                          : rec.focus === "improve"
                          ? "warning"
                          : "neutral"
                      }
                    >
                      {rec.focus === "strength"
                        ? "Strength"
                        : rec.focus === "improve"
                        ? "Improve"
                        : "Not assessed"}
                    </Badge>
                  </div>
                  <span className="font-body text-body-sm text-light-on-surface-muted">{rec.message}</span>
                  <span className="font-body text-body-sm text-light-on-surface">{rec.suggested_task}</span>
                  {rec.evidence.length > 0 && (
                    <span className="font-mono text-mono-sm text-light-on-surface-subtle">
                      Evidence: {rec.evidence.join(" ")}
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <div>
        <Link href="/student/history" className="font-label text-label-md text-light-primary hover:underline">
          View your assessment history →
        </Link>
      </div>
    </div>
  );
}
