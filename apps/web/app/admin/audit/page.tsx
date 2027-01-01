"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  ScrollText,
  Search,
} from "lucide-react";
import { api } from "@/lib/api";
import type { AuditEntry } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 20;

const ACTION_OPTIONS = [
  { value: "", label: "All actions" },
  { value: "student.suspended", label: "Student suspended" },
  { value: "student.reactivated", label: "Student reactivated" },
  { value: "students.bulk_imported", label: "Students bulk imported" },
  { value: "teacher.suspended", label: "Teacher suspended" },
  { value: "teacher.reactivated", label: "Teacher reactivated" },
  { value: "invitation.created", label: "Invitation created" },
  { value: "invitation.revoked", label: "Invitation revoked" },
];

function actionVariant(action: string): "success" | "warning" | "danger" | "neutral" {
  if (action.includes("suspended") || action.includes("revoked")) return "danger";
  if (action.includes("reactivated") || action.includes("created")) return "success";
  if (action.includes("bulk")) return "warning";
  return "neutral";
}

export default function AdminAuditLogPage() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.admin.auditLog({
        action: actionFilter || undefined,
        q: debouncedQuery || undefined,
        limit: PAGE_SIZE,
        skip: page * PAGE_SIZE,
      });
      setEntries(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit log.");
    } finally {
      setLoading(false);
    }
  }, [actionFilter, debouncedQuery, page]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Audit Log
          </h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Append-only record of sensitive administrator actions, scoped to your institution.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 px-4 py-3 rounded bg-light-error-container text-light-on-error-container"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="font-body text-body-sm">{error}</span>
          </div>
          <Button variant="outline" size="sm" onClick={load}>
            Retry
          </Button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center gap-gutter-md">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-light-on-surface-subtle" />
          <Input
            className="pl-8"
            placeholder="Search actor, target, or reason…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search audit log"
          />
        </div>
        <select
          value={actionFilter}
          onChange={(e) => {
            setActionFilter(e.target.value);
            setPage(0);
          }}
          aria-label="Filter by action"
          className="rounded border border-light-outline-subtle bg-light-surface px-3 py-2 font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-indigo"
        >
          {ACTION_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <div className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
        {loading ? (
          <div className="py-10 text-center font-body text-body-sm text-light-on-surface-muted">
            Loading audit entries…
          </div>
        ) : entries.length === 0 ? (
          <div className="py-10 text-center font-body text-body-sm text-light-on-surface-muted flex flex-col items-center gap-2">
            <ScrollText className="w-5 h-5 text-light-on-surface-subtle" aria-hidden="true" />
            <span>No audit entries match the current filters.</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Timestamp</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Action</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Actor</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Target</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-subtle font-body text-body-sm">
                {entries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-light-surface-subtle/50">
                    <td className="px-gutter-md py-3 text-light-on-surface-subtle whitespace-nowrap">
                      {new Date(entry.created_at).toLocaleString()}
                    </td>
                    <td className="px-gutter-md py-3">
                      <Badge variant={actionVariant(entry.action)}>{entry.action}</Badge>
                    </td>
                    <td className="px-gutter-md py-3">
                      <div className="text-light-on-surface font-medium">
                        {entry.actor_name || "System"}
                      </div>
                      <div className="text-light-on-surface-subtle">
                        {entry.actor_email || entry.actor_role || "—"}
                      </div>
                    </td>
                    <td className="px-gutter-md py-3">
                      <div className="text-light-on-surface">{entry.target_label || entry.target_id || "—"}</div>
                      <div className="text-light-on-surface-subtle capitalize">{entry.target_type}</div>
                    </td>
                    <td className="px-gutter-md py-3 text-light-on-surface-muted max-w-xs">
                      {entry.reason || "—"}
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
          Page {page + 1} · Showing {entries.length} entr{entries.length === 1 ? "y" : "ies"}
        </span>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page === 0 || loading}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
          >
            <ChevronLeft className="w-4 h-4" />
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={entries.length < PAGE_SIZE || loading}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
