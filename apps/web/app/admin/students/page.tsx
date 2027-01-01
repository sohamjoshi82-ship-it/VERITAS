"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  RefreshCw,
  Search,
  Upload,
  UserCheck,
  UserX,
  Users,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import type {
  Assessment,
  Student,
  StudentBulkCreateResponse,
  StudentDetail,
} from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { ReasonConfirmModal } from "@/components/admin/reason-confirm-modal";
import { cn } from "@/lib/utils";

type StatusFilter = "all" | "active" | "suspended";
type ActivityFilter = "all" | "active" | "inactive" | "never";

const PAGE_SIZE = 15;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

interface ParsedRow {
  lineNumber: number;
  name: string;
  email: string;
  student_number?: string;
}

interface InvalidRow {
  lineNumber: number;
  raw: string;
  error: string;
}

function parseRoster(text: string): { rows: ParsedRow[]; invalid: InvalidRow[] } {
  const rows: ParsedRow[] = [];
  const invalid: InvalidRow[] = [];
  const seen = new Set<string>();

  const lines = text.split("\n");
  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) return;
    const lineNumber = idx + 1;
    const parts = line.split(/[,\t]/).map((p) => p.trim());
    const [name = "", emailRaw = "", studentNumber = ""] = parts;
    const email = emailRaw.toLowerCase();

    if (name.length < 2) {
      invalid.push({ lineNumber, raw: line, error: "Name must be at least 2 characters." });
      return;
    }
    if (!EMAIL_RE.test(email)) {
      invalid.push({ lineNumber, raw: line, error: "Invalid email address." });
      return;
    }
    if (seen.has(email)) {
      invalid.push({ lineNumber, raw: line, error: "Duplicate email in import list." });
      return;
    }
    seen.add(email);
    rows.push({
      lineNumber,
      name,
      email,
      student_number: studentNumber || undefined,
    });
  });

  return { rows, invalid };
}

export default function AdminStudentsPage() {
  const [students, setStudents] = useState<Student[]>([]);
  const [courses, setCourses] = useState<Assessment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [courseFilter, setCourseFilter] = useState("");
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>("all");
  const [page, setPage] = useState(0);

  // Student detail modal
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detail, setDetail] = useState<StudentDetail | null>(null);

  // Status confirmation modal
  const [statusTarget, setStatusTarget] = useState<Student | null>(null);
  const [statusSubmitting, setStatusSubmitting] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Bulk import with validation preview
  const [showImport, setShowImport] = useState(false);
  const [rosterText, setRosterText] = useState("");
  const [importReason, setImportReason] = useState("");
  const [previewMode, setPreviewMode] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<StudentBulkCreateResponse | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  // Hydrate initial filters from URL deep-links (e.g. from Overview KPI cards).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q");
    const s = params.get("status");
    const c = params.get("course");
    const a = params.get("activity");
    if (q) {
      setSearchInput(q);
      setDebouncedQuery(q);
    }
    if (s === "active" || s === "suspended" || s === "all") setStatusFilter(s);
    if (c) setCourseFilter(c);
    if (a === "active" || a === "inactive" || a === "never" || a === "all") {
      setActivityFilter(a);
    }
  }, []);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    api
      .listAssessments({ scope: "all" })
      .then(setCourses)
      .catch(() => setCourses([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.listStudents({
        q: debouncedQuery || undefined,
        status: statusFilter === "all" ? undefined : statusFilter,
        course: courseFilter || undefined,
        activity: activityFilter === "all" ? undefined : activityFilter,
      });
      setStudents(data);
      setPage(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load students.");
    } finally {
      setLoading(false);
    }
  }, [debouncedQuery, statusFilter, courseFilter, activityFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const parsed = useMemo(() => parseRoster(rosterText), [rosterText]);
  const totalPages = Math.max(1, Math.ceil(students.length / PAGE_SIZE));
  const paginatedStudents = students.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const openDetail = async (student: Student) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailError(null);
    setDetail(null);
    try {
      setDetail(await api.getStudentDetail(student.id));
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Failed to load student details.");
    } finally {
      setDetailLoading(false);
    }
  };

  const confirmStatusChange = async (reason: string) => {
    if (!statusTarget) return;
    const nextStatus = statusTarget.status === "active" ? "suspended" : "active";
    setStatusSubmitting(true);
    setStatusError(null);
    try {
      await api.setStudentStatus(statusTarget.id, nextStatus, reason);
      setNotice(
        `${statusTarget.name}'s account has been ${nextStatus === "active" ? "activated" : "suspended"}.`
      );
      setStatusTarget(null);
      await load();
      if (detail && detail.id === statusTarget.id) {
        setDetail(await api.getStudentDetail(statusTarget.id));
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Failed to update account status.");
    } finally {
      setStatusSubmitting(false);
    }
  };

  const handleApplyImport = async () => {
    if (parsed.rows.length === 0) {
      setImportError("Fix validation errors so at least one valid student row can be imported.");
      return;
    }
    setImporting(true);
    setImportError(null);
    setImportResult(null);
    try {
      const result = await api.bulkCreateStudents(
        parsed.rows.map(({ name, email, student_number }) => ({ name, email, student_number })),
        importReason.trim() || undefined
      );
      setImportResult(result);
      setRosterText("");
      setImportReason("");
      setPreviewMode(false);
      setNotice(`Bulk import finished: ${result.created.length} created, ${result.skipped.length} skipped.`);
      await load();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "Bulk import failed.");
    } finally {
      setImporting(false);
    }
  };

  const copyCredentials = () => {
    if (!importResult) return;
    const text = importResult.created
      .map((c) => `${c.name}, ${c.email}, ${c.temporary_password}`)
      .join("\n");
    void navigator.clipboard?.writeText(text);
    setCopiedCreds(true);
    setTimeout(() => setCopiedCreds(false), 2000);
  };

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Students
          </h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Search, filter, inspect activity, manage account status, and bulk import students.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setShowImport((v) => !v);
              setImportError(null);
            }}
          >
            <Upload className="h-3.5 w-3.5" />
            {showImport ? "Close Import" : "Bulk Import"}
          </Button>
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
          <Button variant="outline" size="sm" onClick={load}>
            Retry
          </Button>
        </div>
      )}

      {showImport && (
        <section className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md">
          <div>
            <h2 className="font-title text-title-lg text-light-on-surface">
              Bulk import students
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-muted mt-1">
              One student per line: <span className="font-mono">Name, email, student number</span>{" "}
              (student number optional). Preview and validate before applying changes. Each new
              account receives a one-time temporary password shown once.
            </p>
          </div>

          <Textarea
            className="font-mono text-body-sm min-h-[130px]"
            value={rosterText}
            onChange={(e) => {
              setRosterText(e.target.value);
              setPreviewMode(false);
            }}
            placeholder={"Ada Lovelace, ada@university.edu, S-2001\nAlan Turing, alan@university.edu, S-2002"}
          />

          <label className="flex flex-col gap-1.5 max-w-lg">
            <span className="font-label text-label-md text-light-on-surface">
              Audit reason (optional)
            </span>
            <Input
              value={importReason}
              onChange={(e) => setImportReason(e.target.value)}
              placeholder="e.g., Fall 2026 CS101 roster onboarding"
              maxLength={300}
            />
          </label>

          {importError && (
            <div role="alert" className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="font-body text-body-sm">{importError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setImportError(null);
                setPreviewMode(true);
              }}
              disabled={!rosterText.trim()}
            >
              Preview &amp; Validate
            </Button>
            {previewMode && parsed.rows.length > 0 && (
              <Button onClick={handleApplyImport} disabled={importing}>
                <Upload className="w-4 h-4" />
                {importing
                  ? "Applying…"
                  : `Apply Import (${parsed.rows.length} valid)`}
              </Button>
            )}
          </div>

          {previewMode && (
            <div className="flex flex-col gap-3 rounded border border-light-outline-subtle bg-light-surface-subtle p-gutter-md">
              <div className="flex flex-wrap items-center gap-3 font-label text-label-md">
                <span className="text-light-tertiary">
                  {parsed.rows.length} valid row{parsed.rows.length === 1 ? "" : "s"}
                </span>
                {parsed.invalid.length > 0 && (
                  <span className="text-light-error">
                    {parsed.invalid.length} invalid row{parsed.invalid.length === 1 ? "" : "s"}
                  </span>
                )}
              </div>

              {parsed.invalid.length > 0 && (
                <div className="rounded border border-light-error/40 bg-light-error-container/60 p-3">
                  <div className="font-label text-label-sm text-light-on-error-container mb-1">
                    Validation errors (these lines will be skipped)
                  </div>
                  <ul className="list-inside list-disc font-body text-body-sm text-light-on-error-container space-y-0.5">
                    {parsed.invalid.map((inv) => (
                      <li key={inv.lineNumber}>
                        Line {inv.lineNumber}: {inv.error} —{" "}
                        <span className="font-mono">{inv.raw}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {parsed.rows.length > 0 && (
                <div className="overflow-x-auto bg-light-surface rounded border border-light-outline-subtle">
                  <table className="w-full text-left border-collapse font-body text-body-sm">
                    <thead>
                      <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                        <th className="px-3 py-2 font-label text-label-md text-light-on-surface-muted">Line</th>
                        <th className="px-3 py-2 font-label text-label-md text-light-on-surface-muted">Name</th>
                        <th className="px-3 py-2 font-label text-label-md text-light-on-surface-muted">Email</th>
                        <th className="px-3 py-2 font-label text-label-md text-light-on-surface-muted">Student no.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline-subtle">
                      {parsed.rows.map((r) => (
                        <tr key={r.lineNumber}>
                          <td className="px-3 py-2 text-light-on-surface-subtle tabular-nums">{r.lineNumber}</td>
                          <td className="px-3 py-2 text-light-on-surface">{r.name}</td>
                          <td className="px-3 py-2 text-light-on-surface-muted">{r.email}</td>
                          <td className="px-3 py-2 font-mono text-light-on-surface-muted">
                            {r.student_number || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {importResult && (
            <div className="flex flex-col gap-3 rounded border border-light-tertiary/40 bg-light-surface p-gutter-md">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-label text-label-md text-light-tertiary">
                  {importResult.created.length} created · {importResult.skipped.length} skipped
                </span>
                {importResult.created.length > 0 && (
                  <Button variant="outline" size="sm" onClick={copyCredentials}>
                    <Copy className="w-3.5 h-3.5" />
                    {copiedCreds ? "Copied" : "Copy one-time credentials"}
                  </Button>
                )}
              </div>
              {importResult.created.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse font-body text-body-sm">
                    <thead>
                      <tr className="bg-light-surface-subtle">
                        <th className="px-3 py-2 font-label text-label-md text-light-on-surface-muted">Name</th>
                        <th className="px-3 py-2 font-label text-label-md text-light-on-surface-muted">Email</th>
                        <th className="px-3 py-2 font-label text-label-md text-light-on-surface-muted">Temp password (shown once)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline-subtle">
                      {importResult.created.map((c) => (
                        <tr key={c.id}>
                          <td className="px-3 py-2 text-light-on-surface">{c.name}</td>
                          <td className="px-3 py-2 text-light-on-surface-muted">{c.email}</td>
                          <td className="px-3 py-2 font-mono text-light-on-surface">{c.temporary_password}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {importResult.skipped.length > 0 && (
                <ul className="list-inside list-disc font-body text-body-sm text-light-warning">
                  {importResult.skipped.map((s, i) => (
                    <li key={i}>
                      {s.email} — {s.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      )}

      {/* Search & Filters */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-gutter-md">
        <div className="relative md:col-span-2">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-light-on-surface-subtle" />
          <Input
            className="pl-8"
            placeholder="Search name, email, or student number…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search students"
          />
        </div>
        <select
          value={courseFilter}
          onChange={(e) => setCourseFilter(e.target.value)}
          aria-label="Filter by course"
          className="rounded border border-light-outline-subtle bg-light-surface px-3 py-2 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo"
        >
          <option value="">All courses</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            aria-label="Filter by status"
            className="flex-1 rounded border border-light-outline-subtle bg-light-surface px-3 py-2 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
          <select
            value={activityFilter}
            onChange={(e) => setActivityFilter(e.target.value as ActivityFilter)}
            aria-label="Filter by activity"
            className="flex-1 rounded border border-light-outline-subtle bg-light-surface px-3 py-2 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo"
          >
            <option value="all">All activity</option>
            <option value="active">Active (30d)</option>
            <option value="inactive">Inactive</option>
            <option value="never">Never signed in</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
        {loading ? (
          <div className="py-10 text-center font-body text-body-sm text-light-on-surface-muted">
            Loading students…
          </div>
        ) : students.length === 0 ? (
          <div className="py-10 text-center font-body text-body-sm text-light-on-surface-muted flex flex-col items-center gap-2">
            <Users className="w-5 h-5 text-light-on-surface-subtle" />
            <span>No students match your filters.</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                  <th scope="col" className="px-gutter-lg py-3 font-label text-label-md text-light-on-surface-muted">Student</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Student no.</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Submissions</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Last sign-in</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Status</th>
                  <th scope="col" className="px-gutter-lg py-3 text-right font-label text-label-md text-light-on-surface-muted">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-subtle">
                {paginatedStudents.map((s) => (
                  <tr key={s.id} className="hover:bg-light-surface-subtle/50 transition-colors">
                    <td className="px-gutter-lg py-3.5">
                      <span className="font-body text-body-md font-medium text-light-on-surface block">
                        {s.name}
                      </span>
                      <span className="font-body text-body-sm text-light-on-surface-subtle">
                        {s.email}
                      </span>
                    </td>
                    <td className="px-gutter-md py-3.5 font-mono text-mono-sm text-light-on-surface-muted">
                      {s.student_number || "—"}
                    </td>
                    <td className="px-gutter-md py-3.5 font-body text-body-md text-light-on-surface-muted tabular-nums">
                      {s.submission_count}
                    </td>
                    <td className="px-gutter-md py-3.5 font-body text-body-sm text-light-on-surface-subtle whitespace-nowrap">
                      {s.last_login_at ? new Date(s.last_login_at).toLocaleDateString() : "Never"}
                    </td>
                    <td className="px-gutter-md py-3.5">
                      <Badge variant={s.status === "active" ? "success" : "danger"}>
                        {s.status}
                      </Badge>
                    </td>
                    <td className="px-gutter-lg py-3.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <Button variant="outline" size="sm" onClick={() => openDetail(s)}>
                          <Eye className="h-3.5 w-3.5" />
                          Details
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setStatusError(null);
                            setStatusTarget(s);
                          }}
                        >
                          {s.status === "active" ? (
                            <>
                              <UserX className="h-3.5 w-3.5" />
                              Suspend
                            </>
                          ) : (
                            <>
                              <UserCheck className="h-3.5 w-3.5" />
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

      {/* Pagination */}
      <div className="flex items-center justify-between">
        <span className="font-body text-body-sm text-light-on-surface-subtle">
          Showing {paginatedStudents.length} of {students.length} student
          {students.length === 1 ? "" : "s"} · Page {page + 1} of {totalPages}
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

      {/* Student Detail Modal */}
      {detailOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-light-on-background/40 backdrop-blur-sm p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
          aria-label="Student account details"
        >
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto bg-light-surface border border-light-outline-subtle rounded-lg shadow-xl p-gutter-lg flex flex-col gap-gutter-md animate-pop-in">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-title text-title-lg text-light-on-surface">
                  {detail?.name || "Student Details"}
                </h2>
                {detail && (
                  <p className="font-body text-body-sm text-light-on-surface-muted">
                    {detail.email} · {detail.student_number || "No student number"}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Close details"
                onClick={() => setDetailOpen(false)}
                className="text-light-on-surface-subtle hover:text-light-on-surface p-1 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {detailLoading ? (
              <div className="py-8 text-center font-body text-body-sm text-light-on-surface-muted">
                Loading account activity…
              </div>
            ) : detailError ? (
              <div role="alert" className="px-3 py-2 rounded bg-light-error-container text-light-on-error-container font-body text-body-sm">
                {detailError}
              </div>
            ) : detail ? (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-body-sm">
                  <div className="p-3 rounded bg-light-surface-subtle border border-light-outline-subtle">
                    <div className="font-label text-label-sm text-light-on-surface-subtle">Status</div>
                    <Badge variant={detail.status === "active" ? "success" : "danger"} className="mt-1">
                      {detail.status}
                    </Badge>
                  </div>
                  <div className="p-3 rounded bg-light-surface-subtle border border-light-outline-subtle">
                    <div className="font-label text-label-sm text-light-on-surface-subtle">Submissions</div>
                    <div className="font-title text-title-md text-light-on-surface mt-1 tabular-nums">
                      {detail.submission_count}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-light-surface-subtle border border-light-outline-subtle">
                    <div className="font-label text-label-sm text-light-on-surface-subtle">Created</div>
                    <div className="font-body text-body-sm text-light-on-surface mt-1">
                      {new Date(detail.created_at).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="p-3 rounded bg-light-surface-subtle border border-light-outline-subtle">
                    <div className="font-label text-label-sm text-light-on-surface-subtle">Last sign-in</div>
                    <div className="font-body text-body-sm text-light-on-surface mt-1">
                      {detail.last_login_at
                        ? new Date(detail.last_login_at).toLocaleDateString()
                        : "Never"}
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="font-title text-title-md text-light-on-surface mb-2">
                    Assessment Activity
                  </h3>
                  {detail.activity.length === 0 ? (
                    <p className="font-body text-body-sm text-light-on-surface-muted py-4">
                      No submissions recorded for this student yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto border border-light-outline-subtle rounded">
                      <table className="w-full text-left border-collapse font-body text-body-sm">
                        <thead>
                          <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                            <th className="px-3 py-2 font-label text-label-sm text-light-on-surface-muted">Assessment</th>
                            <th className="px-3 py-2 font-label text-label-sm text-light-on-surface-muted">Submitted</th>
                            <th className="px-3 py-2 font-label text-label-sm text-light-on-surface-muted">Viva</th>
                            <th className="px-3 py-2 font-label text-label-sm text-light-on-surface-muted">Practical</th>
                            <th className="px-3 py-2 font-label text-label-sm text-light-on-surface-muted">Decision</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-light-outline-subtle">
                          {detail.activity.map((act) => (
                            <tr key={act.submission_id}>
                              <td className="px-3 py-2 text-light-on-surface">
                                {act.assessment_title || "Assessment"}
                              </td>
                              <td className="px-3 py-2 text-light-on-surface-subtle whitespace-nowrap">
                                {new Date(act.submitted_at).toLocaleDateString()}
                              </td>
                              <td className="px-3 py-2 text-light-on-surface-muted capitalize">
                                {act.viva_status || "—"}
                              </td>
                              <td className="px-3 py-2 text-light-on-surface-muted capitalize">
                                {act.practical_status || "—"}
                              </td>
                              <td className="px-3 py-2">
                                <Badge
                                  variant={
                                    act.evidence_decision === "approved" ||
                                    act.evidence_decision === "overridden"
                                      ? "success"
                                      : act.evidence_decision === "needs_followup"
                                        ? "warning"
                                        : "neutral"
                                  }
                                >
                                  {act.evidence_decision || "pending"}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* Suspend / Activate Confirmation Modal */}
      <ReasonConfirmModal
        open={Boolean(statusTarget)}
        title={
          statusTarget?.status === "active"
            ? `Suspend ${statusTarget.name}?`
            : `Activate ${statusTarget?.name}?`
        }
        description={
          statusTarget?.status === "active"
            ? "Suspended students are blocked from signing in until reactivated."
            : "This student will immediately regain access to their account."
        }
        confirmLabel={statusTarget?.status === "active" ? "Suspend Account" : "Activate Account"}
        confirmVariant={statusTarget?.status === "active" ? "danger" : "default"}
        submitting={statusSubmitting}
        error={statusError}
        onCancel={() => {
          setStatusTarget(null);
          setStatusError(null);
        }}
        onConfirm={confirmStatusChange}
      />
    </div>
  );
}
