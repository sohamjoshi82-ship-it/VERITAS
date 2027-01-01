"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  GraduationCap,
  KeyRound,
  RefreshCw,
  Search,
  UserCheck,
  UserX,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Teacher } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ReasonConfirmModal } from "@/components/admin/reason-confirm-modal";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 15;

export default function AdminFacultyPage() {
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "suspended">("all");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [page, setPage] = useState(0);

  const [detailTeacher, setDetailTeacher] = useState<Teacher | null>(null);
  const [statusTarget, setStatusTarget] = useState<Teacher | null>(null);
  const [statusSubmitting, setStatusSubmitting] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadTeachers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.admin.listTeachers({
        q: debouncedQuery || undefined,
        status: statusFilter === "all" ? undefined : statusFilter,
        department: departmentFilter || undefined,
      });
      setTeachers(data);
      setPage(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load faculty accounts.");
    } finally {
      setLoading(false);
    }
  }, [debouncedQuery, statusFilter, departmentFilter]);

  useEffect(() => {
    void loadTeachers();
  }, [loadTeachers]);

  const departments = useMemo(() => {
    const set = new Set<string>();
    teachers.forEach((t) => {
      if (t.department) set.add(t.department);
    });
    return Array.from(set).sort();
  }, [teachers]);

  const totalPages = Math.max(1, Math.ceil(teachers.length / PAGE_SIZE));
  const paginated = teachers.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const confirmStatus = async (reason: string) => {
    if (!statusTarget) return;
    const next = statusTarget.status === "active" ? "suspended" : "active";
    setStatusSubmitting(true);
    setStatusError(null);
    try {
      const updated = await api.admin.setTeacherStatus(statusTarget.id, next, reason);
      setNotice(
        `${updated.name}'s account has been ${next === "active" ? "reactivated" : "suspended"}.`
      );
      setStatusTarget(null);
      if (detailTeacher?.id === updated.id) setDetailTeacher(updated);
      await loadTeachers();
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Failed to update faculty status.");
    } finally {
      setStatusSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">Faculty</h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Search, inspect departments, assigned courses, and manage faculty account status.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={loadTeachers} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
          <Link href="/admin/invitations">
            <Button size="sm">
              <KeyRound className="h-3.5 w-3.5" />
              Invite Faculty
            </Button>
          </Link>
        </div>
      </div>

      {notice && (
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 rounded bg-light-surface border border-light-tertiary text-light-on-surface">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-light-tertiary shrink-0" />
            <span className="font-body text-body-sm">{notice}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setNotice(null)}
            className="text-light-on-surface-subtle hover:text-light-on-surface"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 px-4 py-3 rounded bg-light-error-container text-light-on-error-container"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="font-body text-body-sm">{error}</span>
          </div>
          <Button variant="outline" size="sm" onClick={loadTeachers}>
            Retry
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-gutter-md">
        <div className="relative md:col-span-2">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-light-on-surface-subtle" />
          <Input
            className="pl-8"
            placeholder="Search faculty name, email, or department…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search faculty"
          />
        </div>
        <select
          value={departmentFilter}
          onChange={(e) => setDepartmentFilter(e.target.value)}
          aria-label="Filter by department"
          className="rounded border border-light-outline-subtle bg-light-surface px-3 py-2 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo"
        >
          <option value="">All departments</option>
          {departments.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as "all" | "active" | "suspended")}
          aria-label="Filter by status"
          className="rounded border border-light-outline-subtle bg-light-surface px-3 py-2 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo"
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
        </select>
      </div>

      <div className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
        {loading ? (
          <div className="py-10 text-center font-body text-body-sm text-light-on-surface-muted">
            Loading faculty accounts…
          </div>
        ) : teachers.length === 0 ? (
          <div className="py-10 text-center font-body text-body-sm text-light-on-surface-muted flex flex-col items-center gap-2">
            <GraduationCap className="w-5 h-5 text-light-on-surface-subtle" />
            <span>No faculty accounts match your filters.</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                  <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Faculty</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Department</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Assigned courses</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Last active</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Status</th>
                  <th scope="col" className="px-gutter-lg py-3 text-right font-label text-label-md text-light-on-surface-muted">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-subtle">
                {paginated.map((t) => (
                  <tr key={t.id} className="hover:bg-light-surface-subtle/50">
                    <td className="px-gutter-lg py-3.5">
                      <span className="font-body text-body-md font-medium text-light-on-surface block">
                        {t.name}
                      </span>
                      <span className="font-body text-body-sm text-light-on-surface-subtle">
                        {t.email}
                      </span>
                    </td>
                    <td className="px-gutter-md py-3.5 font-body text-body-sm text-light-on-surface-muted">
                      {t.department || "—"}
                    </td>
                    <td className="px-gutter-md py-3.5 font-body text-body-sm text-light-on-surface-muted">
                      <span className="tabular-nums font-medium text-light-on-surface">
                        {t.assessments_owned}
                      </span>
                      {t.assigned_courses.length > 0 && (
                        <span className="block text-light-on-surface-subtle truncate max-w-[220px]">
                          {t.assigned_courses.slice(0, 2).join(", ")}
                          {t.assigned_courses.length > 2 ? ` +${t.assigned_courses.length - 2}` : ""}
                        </span>
                      )}
                    </td>
                    <td className="px-gutter-md py-3.5 font-body text-body-sm text-light-on-surface-subtle whitespace-nowrap">
                      {t.last_login_at ? new Date(t.last_login_at).toLocaleDateString() : "Never"}
                    </td>
                    <td className="px-gutter-md py-3.5">
                      <Badge variant={t.status === "active" ? "success" : "danger"}>
                        {t.status}
                      </Badge>
                    </td>
                    <td className="px-gutter-lg py-3.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <Button variant="outline" size="sm" onClick={() => setDetailTeacher(t)}>
                          <Eye className="w-3.5 h-3.5" />
                          View
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setStatusError(null);
                            setStatusTarget(t);
                          }}
                        >
                          {t.status === "active" ? (
                            <>
                              <UserX className="w-3.5 h-3.5" />
                              Suspend
                            </>
                          ) : (
                            <>
                              <UserCheck className="w-3.5 h-3.5" />
                              Activate
                            </>
                          )}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between">
        <span className="font-body text-body-sm text-light-on-surface-subtle">
          Showing {paginated.length} of {teachers.length} faculty member
          {teachers.length === 1 ? "" : "s"} · Page {page + 1} of {totalPages}
        </span>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
          >
            <ChevronLeft className="w-4 h-4" />
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={page + 1 >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
          >
            Next
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {detailTeacher && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-light-on-background/40 backdrop-blur-sm p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
          aria-label="Faculty profile details"
        >
          <div className="w-full max-w-lg bg-light-surface border border-light-outline-subtle rounded-lg shadow-xl p-gutter-lg flex flex-col gap-gutter-md animate-pop-in">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-title text-title-lg text-light-on-surface">
                  {detailTeacher.name}
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-muted">
                  {detailTeacher.email}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close faculty details"
                onClick={() => setDetailTeacher(null)}
                className="text-light-on-surface-subtle hover:text-light-on-surface p-1 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-body-sm">
              <div className="p-3 rounded bg-light-surface-subtle border border-light-outline-subtle">
                <div className="font-label text-label-sm text-light-on-surface-subtle">Department</div>
                <div className="text-light-on-surface mt-1">{detailTeacher.department || "—"}</div>
              </div>
              <div className="p-3 rounded bg-light-surface-subtle border border-light-outline-subtle">
                <div className="font-label text-label-sm text-light-on-surface-subtle">Status</div>
                <Badge variant={detailTeacher.status === "active" ? "success" : "danger"} className="mt-1">
                  {detailTeacher.status}
                </Badge>
              </div>
              <div className="p-3 rounded bg-light-surface-subtle border border-light-outline-subtle">
                <div className="font-label text-label-sm text-light-on-surface-subtle">Joined</div>
                <div className="text-light-on-surface mt-1">
                  {new Date(detailTeacher.created_at).toLocaleDateString()}
                </div>
              </div>
              <div className="p-3 rounded bg-light-surface-subtle border border-light-outline-subtle">
                <div className="font-label text-label-sm text-light-on-surface-subtle">Last active</div>
                <div className="text-light-on-surface mt-1">
                  {detailTeacher.last_login_at
                    ? new Date(detailTeacher.last_login_at).toLocaleString()
                    : "Never"}
                </div>
              </div>
            </div>
            <div>
              <h3 className="font-title text-title-md text-light-on-surface mb-2">
                Assigned Courses ({detailTeacher.assigned_courses.length})
              </h3>
              {detailTeacher.assigned_courses.length === 0 ? (
                <p className="font-body text-body-sm text-light-on-surface-muted">
                  No courses assigned yet.
                </p>
              ) : (
                <ul className="list-inside list-disc font-body text-body-sm text-light-on-surface space-y-1">
                  {detailTeacher.assigned_courses.map((course, idx) => (
                    <li key={`${course}-${idx}`}>{course}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      <ReasonConfirmModal
        open={Boolean(statusTarget)}
        title={
          statusTarget?.status === "active"
            ? `Suspend ${statusTarget.name}?`
            : `Reactivate ${statusTarget?.name}?`
        }
        description={
          statusTarget?.status === "active"
            ? "Suspended faculty cannot sign in or manage coursework until reactivated."
            : "This faculty member will regain access to their workspace."
        }
        confirmLabel={statusTarget?.status === "active" ? "Suspend Faculty" : "Reactivate Faculty"}
        confirmVariant={statusTarget?.status === "active" ? "danger" : "default"}
        submitting={statusSubmitting}
        error={statusError}
        onCancel={() => {
          setStatusTarget(null);
          setStatusError(null);
        }}
        onConfirm={confirmStatus}
      />
    </div>
  );
}
