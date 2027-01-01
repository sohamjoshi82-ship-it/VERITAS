"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  CalendarClock,
  Copy,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Undo2,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Assessment } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type StatusFilter = "all" | "draft" | "published" | "archived";

const statusVariant = (status: string) => {
  if (status === "published") return "success" as const;
  if (status === "archived") return "neutral" as const;
  return "warning" as const;
};

function formatDate(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function ManageAssessmentsPage() {
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [editingDeadline, setEditingDeadline] = useState<string | null>(null);
  const [deadlineDraft, setDeadlineDraft] = useState("");

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setAssessments(await api.listAssessments());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load assessments");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const counts = useMemo(
    () => ({
      all: assessments.length,
      draft: assessments.filter((a) => a.status === "draft").length,
      published: assessments.filter((a) => a.status === "published").length,
      archived: assessments.filter((a) => a.status === "archived").length,
    }),
    [assessments]
  );

  const visible = useMemo(
    () => (filter === "all" ? assessments : assessments.filter((a) => a.status === filter)),
    [assessments, filter]
  );

  const runAction = async (id: string, action: () => Promise<unknown>) => {
    setBusyId(id);
    setError(null);
    try {
      await action();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyId(null);
    }
  };

  const setStatus = (id: string, status: "draft" | "published" | "archived") =>
    runAction(id, () => api.updateAssessment(id, { status }));

  const duplicate = (id: string) => runAction(id, () => api.duplicateAssessment(id));

  const remove = (a: Assessment) => {
    const confirmed = window.confirm(
      `Delete "${a.title}"?\n\nThis permanently removes the assessment and all of its submissions, viva sessions, evidence and practical runs. This cannot be undone.`
    );
    if (!confirmed) return;
    runAction(a.id, () => api.deleteAssessment(a.id));
  };

  const startDeadlineEdit = (a: Assessment) => {
    setEditingDeadline(a.id);
    setDeadlineDraft(a.deadline ? new Date(a.deadline).toISOString().slice(0, 16) : "");
  };

  const saveDeadline = (id: string) => {
    const iso = deadlineDraft ? new Date(deadlineDraft).toISOString() : null;
    setEditingDeadline(null);
    runAction(id, () => api.updateAssessment(id, { deadline: iso }));
  };

  const filters: { key: StatusFilter; label: string }[] = [
    { key: "all", label: `All (${counts.all})` },
    { key: "published", label: `Published (${counts.published})` },
    { key: "draft", label: `Drafts (${counts.draft})` },
    { key: "archived", label: `Archived (${counts.archived})` },
  ];

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Manage Assessments
          </h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Control the assessment lifecycle — publish, archive, set deadlines, clone or remove.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
          <Link href="/faculty/assessments/new">
            <Button size="sm">
              <Plus className="h-3.5 w-3.5" />
              Create Assessment
            </Button>
          </Link>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="font-body text-body-sm">{error}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Filter by status">
        {filters.map((f) => (
          <button
            key={f.key}
            type="button"
            role="tab"
            aria-selected={filter === f.key}
            onClick={() => setFilter(f.key)}
            className={cn(
              "px-3 py-1.5 rounded-full font-label text-label-md border transition-colors duration-state-change",
              filter === f.key
                ? "bg-primary-tint border-light-primary text-light-primary"
                : "bg-light-surface border-light-outline-subtle text-light-on-surface-muted hover:text-light-on-surface"
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
        {loading ? (
          <div className="divide-y divide-light-outline-subtle" aria-hidden="true">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-lg px-gutter-lg py-3.5">
                <div className="flex flex-col gap-1.5 flex-1">
                  <Skeleton className="h-4 w-48" />
                  <Skeleton className="h-3 w-64" />
                </div>
                <Skeleton className="h-5 w-20 rounded-full" />
                <Skeleton className="h-4 w-10" />
                <Skeleton className="h-8 w-24 rounded" />
              </div>
            ))}
          </div>
        ) : visible.length === 0 ? (
          <EmptyState
            icon={Layers}
            title={assessments.length === 0 ? "No assessments yet" : "Nothing in this view"}
            description={
              assessments.length === 0
                ? "Create your first assessment to start collecting verified student submissions."
                : "There are no assessments with this status. Try a different filter."
            }
            action={
              assessments.length === 0 ? (
                <Link href="/faculty/assessments/new">
                  <Button size="sm">
                    <Plus className="h-3.5 w-3.5" />
                    Create Assessment
                  </Button>
                </Link>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                  <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Assessment</th>
                  <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Status</th>
                  <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Submissions</th>
                  <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Deadline</th>
                  <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Created</th>
                  <th scope="col" className="px-gutter-lg py-3 text-right font-label text-label-md text-light-on-surface-muted">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-subtle">
                {visible.map((a) => {
                  const busy = busyId === a.id;
                  return (
                    <tr key={a.id} className="hover:bg-light-surface-subtle/50 transition-colors duration-state-change align-top">
                      <td className="px-gutter-lg py-3.5 max-w-xs">
                        <span className="font-body text-body-md font-medium text-light-on-surface block">
                          {a.title}
                        </span>
                        <span className="font-body text-body-sm text-light-on-surface-subtle line-clamp-1">
                          {a.description}
                        </span>
                      </td>
                      <td className="px-gutter-lg py-3.5">
                        <Badge variant={statusVariant(a.status)}>{a.status}</Badge>
                      </td>
                      <td className="px-gutter-lg py-3.5 font-body text-body-md text-light-on-surface-muted tabular-nums">
                        {a.submission_count ?? 0}
                      </td>
                      <td className="px-gutter-lg py-3.5">
                        {editingDeadline === a.id ? (
                          <div className="flex items-center gap-2">
                            <Input
                              type="datetime-local"
                              className="h-8 w-52"
                              value={deadlineDraft}
                              onChange={(e) => setDeadlineDraft(e.target.value)}
                            />
                            <Button size="sm" variant="outline" onClick={() => saveDeadline(a.id)}>
                              Save
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setEditingDeadline(null)}>
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => startDeadlineEdit(a)}
                            className="inline-flex items-center gap-1.5 font-body text-body-sm text-light-on-surface-muted hover:text-light-primary transition-colors duration-state-change"
                          >
                            <CalendarClock className="w-3.5 h-3.5" />
                            {a.deadline ? formatDate(a.deadline) : "Set deadline"}
                          </button>
                        )}
                      </td>
                      <td className="px-gutter-lg py-3.5 font-body text-body-sm text-light-on-surface-subtle whitespace-nowrap">
                        {formatDate(a.created_at)}
                      </td>
                      <td className="px-gutter-lg py-3.5">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {a.status !== "published" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => setStatus(a.id, "published")}
                              title="Publish so students can see and submit"
                            >
                              <Send className="h-3.5 w-3.5" />
                              Publish
                            </Button>
                          )}
                          {a.status === "published" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => setStatus(a.id, "draft")}
                              title="Return to draft; hidden from students"
                            >
                              <Undo2 className="h-3.5 w-3.5" />
                              Unpublish
                            </Button>
                          )}
                          {a.status !== "archived" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => setStatus(a.id, "archived")}
                              title="Archive; kept for records, hidden from students"
                            >
                              <Archive className="h-3.5 w-3.5" />
                              Archive
                            </Button>
                          )}
                          {a.status === "archived" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => setStatus(a.id, "draft")}
                              title="Restore to draft"
                            >
                              <ArchiveRestore className="h-3.5 w-3.5" />
                              Restore
                            </Button>
                          )}
                          <Link href={`/faculty/assessments/${a.id}/edit`}>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              title="Edit questions, languages and settings"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </Button>
                          </Link>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => duplicate(a.id)}
                            title="Clone as a fresh draft"
                          >
                            <Copy className="h-3.5 w-3.5" />
                            Duplicate
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => remove(a)}
                            className="text-light-error hover:text-brand-coral"
                            title="Delete assessment and all related records"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
