"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, HelpCircle, Layers, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import type { Assessment, QuestionBankResponse, QuestionQualityItem } from "@/lib/types";
import { Badge } from "@/components/ui/badge";

const qualityVariant = (label: string) => {
  switch (label) {
    case "strong":
      return "success" as const;
    case "fair":
      return "warning" as const;
    case "weak":
      return "danger" as const;
    default:
      return "neutral" as const;
  }
};

function Kpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <article className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-2">
      <span className="font-label text-label-md text-light-on-surface-muted">{label}</span>
      <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">{value}</span>
      <span className="font-body text-body-sm text-light-on-surface-subtle">{hint}</span>
    </article>
  );
}

export default function FacultyQuestionBankPage() {
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [data, setData] = useState<QuestionBankResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await api.listAssessments();
        if (!cancelled) setAssessments(list);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load assessments");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const bank = await api.getQuestionBank(selected || undefined);
        if (!cancelled) setData(bank);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load the question bank");
          setData(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selected]);

  const pct = (value: number) => `${Math.round(value * 100)}%`;

  const avgQuality =
    data && data.items.length > 0
      ? Math.round(
          (data.items.reduce((sum, i) => sum + i.quality_score, 0) / data.items.length) * 100
        )
      : null;

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">Question Bank</h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Generated viva questions grouped into recurring themes, each scored on a real
            evidence-based quality indicator. Nothing here is estimated.
          </p>
        </div>
        <label className="flex items-center gap-2 font-label text-label-md text-light-on-surface-muted shrink-0">
          Assessment
          <select
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            className="rounded border border-light-outline-subtle bg-light-surface px-2 py-1.5 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo max-w-xs"
          >
            <option value="">All assessments</option>
            {assessments.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && (
        <div className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="font-body text-body-sm">{error}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-light-on-surface-muted font-body text-body-md">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          Loading question bank…
        </div>
      ) : !data || data.total_questions === 0 ? (
        <div className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-xl text-center shadow-sm">
          <p className="font-body text-body-sm text-light-on-surface-muted">
            No viva questions generated yet. Questions appear once students start an AI Viva.
          </p>
        </div>
      ) : (
        <>
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
            <Kpi
              label="Questions"
              value={String(data.total_questions)}
              hint={`${data.items.length} recurring theme(s)`}
            />
            <Kpi
              label="Submissions"
              value={String(data.total_submissions)}
              hint="In scope for this view"
            />
            <Kpi
              label="Avg. Quality"
              value={avgQuality == null ? "—" : `${avgQuality}%`}
              hint="Answered & resolved without follow-up"
            />
          </section>

          <section className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
            <div className="px-gutter-lg py-4 border-b border-light-outline-subtle flex items-center justify-between">
              <div>
                <h2 className="font-title text-title-lg text-light-on-surface">Question themes</h2>
                <p className="font-body text-body-sm text-light-on-surface-subtle">
                  Grouped by concept and question type. Quality rewards themes that are answered and
                  resolved without heavy follow-up.
                </p>
              </div>
              <Layers className="w-5 h-5 text-light-primary" aria-hidden="true" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Concept</th>
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Type</th>
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Difficulty</th>
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Asked</th>
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Answered</th>
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Understanding</th>
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Follow-ups</th>
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Quality</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-subtle">
                  {data.items.map((item: QuestionQualityItem, idx) => (
                    <tr
                      key={`${item.concept}-${item.question_type}-${idx}`}
                      className="hover:bg-light-surface-subtle/50 transition-colors duration-state-change align-top"
                    >
                      <td className="px-gutter-lg py-3.5">
                        <div className="font-body text-body-md text-light-on-surface">{item.concept}</div>
                        {item.notes.length > 0 && (
                          <ul className="mt-1 space-y-0.5">
                            {item.notes.map((n, i) => (
                              <li key={i} className="font-body text-body-sm text-light-on-surface-subtle">
                                {n}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="px-gutter-lg py-3.5 font-body text-body-sm text-light-on-surface-muted">
                        {item.question_type.replace(/_/g, " ")}
                      </td>
                      <td className="px-gutter-lg py-3.5">
                        <Badge variant="neutral">{item.difficulty}</Badge>
                      </td>
                      <td className="px-gutter-lg py-3.5 font-mono text-mono-sm text-light-on-surface-muted tabular-nums">
                        {item.times_generated}
                      </td>
                      <td className="px-gutter-lg py-3.5 font-body text-body-sm text-light-on-surface-muted tabular-nums">
                        {item.times_answered} ({pct(item.answer_rate)})
                      </td>
                      <td className="px-gutter-lg py-3.5 font-body text-body-sm text-light-on-surface-muted tabular-nums">
                        {pct(item.understanding_rate)}
                      </td>
                      <td className="px-gutter-lg py-3.5 font-body text-body-sm text-light-on-surface-muted tabular-nums">
                        {item.followups_required} ({pct(item.followup_rate)})
                      </td>
                      <td className="px-gutter-lg py-3.5">
                        <Badge variant={qualityVariant(item.quality_label)}>
                          {item.quality_label} · {pct(item.quality_score)}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-light-on-surface-subtle" aria-hidden="true" />
            <span className="font-body text-body-sm text-light-on-surface-subtle">
              Quality is advisory — a low score flags a theme worth reviewing, not a defect.
            </span>
          </div>
        </>
      )}
    </div>
  );
}
