"use client";

import React, { useMemo, useState } from "react";
import { AlertCircle, Loader2, Plus, Scale, X } from "lucide-react";
import { api } from "@/lib/api";
import type { MasteryLevel, StudentPerformance } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const masteryVariant = (mastery: MasteryLevel) => {
  if (mastery === "Strong") return "success" as const;
  if (mastery === "Developing") return "warning" as const;
  if (mastery === "Needs improvement") return "danger" as const;
  return "neutral" as const;
};

const pct = (value: number) => `${Math.round(value * 100)}%`;

interface MetricRow {
  label: string;
  value: (s: StudentPerformance) => string;
}

const METRICS: MetricRow[] = [
  { label: "Started assessments", value: (s) => String(s.started_assessments) },
  { label: "Faculty-approved results", value: (s) => String(s.completed_assessments) },
  {
    label: "Average provisional mark",
    value: (s) => (s.average_provisional_mark == null ? "Insufficient evidence" : `${s.average_provisional_mark}/100`),
  },
  { label: "Viva completion", value: (s) => pct(s.viva_completion_rate) },
  { label: "Practical pass rate", value: (s) => pct(s.practical_pass_rate) },
  { label: "Demonstrated concepts", value: (s) => String(s.strengths.length) },
];

export default function FacultyComparePage() {
  const [input, setInput] = useState("");
  const [identifiers, setIdentifiers] = useState<string[]>([]);
  const [snapshots, setSnapshots] = useState<StudentPerformance[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addIdentifier = () => {
    const value = input.trim();
    if (!value || identifiers.includes(value) || identifiers.length >= 5) return;
    setIdentifiers((prev) => [...prev, value]);
    setInput("");
  };

  const removeIdentifier = (id: string) => {
    setIdentifiers((prev) => prev.filter((x) => x !== id));
  };

  const compare = async () => {
    if (identifiers.length === 0) return;
    setLoading(true);
    setError(null);
    try {
      setSnapshots(await api.compareStudents(identifiers));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to compare students");
      setSnapshots(null);
    } finally {
      setLoading(false);
    }
  };

  // Union of concepts across the compared students, so an unassessed concept is
  // shown as "Insufficient evidence" rather than being quietly omitted.
  const concepts = useMemo(() => {
    if (!snapshots) return [] as string[];
    const set = new Set<string>();
    snapshots.forEach((s) => s.concept_mastery.forEach((c) => set.add(c.concept)));
    return Array.from(set).sort();
  }, [snapshots]);

  const masteryFor = (snapshot: StudentPerformance, concept: string): MasteryLevel | null => {
    const found = snapshot.concept_mastery.find((c) => c.concept === concept);
    return found ? found.mastery : null;
  };

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col gap-1">
        <h1 className="font-headline text-headline-lg text-light-on-surface">Student Comparison</h1>
        <p className="font-body text-body-md text-light-on-surface-muted">
          Compare students on rubric, viva, practical and concept evidence. Students without evidence
          are reported as <span className="font-medium">Insufficient evidence</span> — never ranked as
          failing.
        </p>
      </div>

      <section className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
        <div className="flex flex-col sm:flex-row sm:items-end gap-gutter-md">
          <label className="flex flex-col gap-1 flex-1 max-w-sm">
            <span className="font-label text-label-md text-light-on-surface-muted">Student identifier</span>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addIdentifier();
                }
              }}
              placeholder="e.g. 2025001 or student.name"
              className="rounded border border-light-outline-subtle bg-light-surface px-3 py-2 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo"
            />
          </label>
          <Button variant="secondary" size="md" onClick={addIdentifier} disabled={identifiers.length >= 5}>
            <Plus className="w-4 h-4" />
            Add
          </Button>
          <Button size="md" onClick={compare} disabled={identifiers.length === 0 || loading}>
            <Scale className="w-4 h-4" />
            {loading ? "Comparing…" : "Compare"}
          </Button>
        </div>

        {identifiers.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {identifiers.map((id) => (
              <span
                key={id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary-tint text-light-primary font-label text-label-md"
              >
                {id}
                <button
                  type="button"
                  aria-label={`Remove ${id}`}
                  onClick={() => removeIdentifier(id)}
                  className="hover:text-light-on-surface"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </span>
            ))}
          </div>
        )}
        <p className="font-body text-body-sm text-light-on-surface-subtle">
          Up to 5 students. Comparison uses only each student&apos;s real evidence.
        </p>
      </section>

      {error && (
        <div className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="font-body text-body-sm">{error}</span>
        </div>
      )}

      {loading && (
        <div className="flex items-center gap-2 text-light-on-surface-muted font-body text-body-md">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          Loading comparison…
        </div>
      )}

      {snapshots && snapshots.length > 0 && !loading && (
        <>
          <section className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
            <div className="px-gutter-lg py-4 border-b border-light-outline-subtle">
              <h2 className="font-title text-title-lg text-light-on-surface">Performance</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                    <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Metric</th>
                    {snapshots.map((s) => (
                      <th key={s.student_identifier || "unknown"} scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface">
                        {s.student_identifier || "Unknown"}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-subtle">
                  {METRICS.map((m) => (
                    <tr key={m.label}>
                      <td className="px-gutter-lg py-3 font-body text-body-sm text-light-on-surface-muted">{m.label}</td>
                      {snapshots.map((s) => {
                        const value = m.value(s);
                        return (
                          <td key={s.student_identifier || "unknown"} className="px-gutter-lg py-3">
                            {value === "Insufficient evidence" ? (
                              <Badge variant="neutral">{value}</Badge>
                            ) : (
                              <span className="font-body text-body-md text-light-on-surface tabular-nums">{value}</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
            <div className="px-gutter-lg py-4 border-b border-light-outline-subtle">
              <h2 className="font-title text-title-lg text-light-on-surface">Concept mastery</h2>
              <p className="font-body text-body-sm text-light-on-surface-subtle">
                Derived only from viva answers. A dash means the concept was never assessed for that student.
              </p>
            </div>
            {concepts.length === 0 ? (
              <p className="px-gutter-lg py-6 font-body text-body-sm text-light-on-surface-muted">
                No viva evidence for the compared students yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                      <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Concept</th>
                      {snapshots.map((s) => (
                        <th key={s.student_identifier || "unknown"} scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface">
                          {s.student_identifier || "Unknown"}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-subtle">
                    {concepts.map((concept) => (
                      <tr key={concept}>
                        <td className="px-gutter-lg py-3 font-body text-body-md text-light-on-surface">{concept}</td>
                        {snapshots.map((s) => {
                          const mastery = masteryFor(s, concept);
                          return (
                            <td key={s.student_identifier || "unknown"} className="px-gutter-lg py-3">
                              {mastery ? (
                                <Badge variant={masteryVariant(mastery)}>{mastery}</Badge>
                              ) : (
                                <span className="font-body text-body-sm text-light-on-surface-subtle">—</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
