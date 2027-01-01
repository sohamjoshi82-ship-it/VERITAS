"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import type {
  InvitationCreated,
  InvitationStatus,
  InvitationSummary,
} from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ReasonConfirmModal } from "@/components/admin/reason-confirm-modal";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 15;

function invBadgeVariant(status: InvitationStatus): "success" | "warning" | "danger" | "neutral" {
  if (status === "accepted") return "success";
  if (status === "pending") return "warning";
  if (status === "revoked") return "danger";
  return "neutral";
}

export default function AdminInvitationsPage() {
  const [invitations, setInvitations] = useState<InvitationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<"all" | InvitationStatus>("all");
  const [searchInput, setSearchInput] = useState("");
  const [page, setPage] = useState(0);

  const [invName, setInvName] = useState("");
  const [invEmail, setInvEmail] = useState("");
  const [invDepartment, setInvDepartment] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createdInvite, setCreatedInvite] = useState<InvitationCreated | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [resendingId, setResendingId] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<InvitationSummary | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setInvitations(await api.auth.listInvitations());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load invitations.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return invitations.filter((inv) => {
      if (statusFilter !== "all" && inv.status !== statusFilter) return false;
      if (!q) return true;
      return [inv.name, inv.email, inv.department, inv.issuer_name]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [invitations, statusFilter, searchInput]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    setCreatedInvite(null);
    if (invName.trim().length < 2) {
      setCreateError("Faculty name must be at least 2 characters.");
      return;
    }
    if (!invEmail.trim().includes("@")) {
      setCreateError("Enter a valid institutional email address.");
      return;
    }
    setCreating(true);
    try {
      const created = await api.auth.createInvitation({
        name: invName.trim(),
        email: invEmail.trim().toLowerCase(),
        department: invDepartment.trim() || undefined,
        role: "faculty",
      });
      setCreatedInvite(created);
      setInvName("");
      setInvEmail("");
      setInvDepartment("");
      setNotice(`One-time code issued for ${created.email}. Copy it now — it will not be shown again.`);
      await load();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Failed to issue invitation.");
    } finally {
      setCreating(false);
    }
  };

  const handleResend = async (inv: InvitationSummary) => {
    setError(null);
    setResendingId(inv.id);
    try {
      const reissued = await api.auth.resendInvitation(inv.id);
      setCreatedInvite(reissued);
      setNotice(
        `Invitation resent for ${reissued.email || reissued.name || "faculty"}. The previous code was revoked.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resend invitation.");
    } finally {
      setResendingId(null);
    }
  };

  const confirmRevoke = async (reason: string) => {
    if (!revokeTarget) return;
    setRevoking(true);
    setRevokeError(null);
    try {
      await api.auth.revokeInvitation(revokeTarget.id, reason);
      setNotice(`Invitation for ${revokeTarget.email || "faculty"} has been revoked.`);
      setRevokeTarget(null);
      await load();
    } catch (err) {
      setRevokeError(err instanceof Error ? err.message : "Failed to revoke invitation.");
    } finally {
      setRevoking(false);
    }
  };

  const activationUrl = (token: string) =>
    typeof window === "undefined"
      ? `/activate?token=${encodeURIComponent(token)}`
      : `${window.location.origin}/activate?token=${encodeURIComponent(token)}`;

  const copyCode = (token: string) => {
    void navigator.clipboard?.writeText(token);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const copyLink = (token: string) => {
    void navigator.clipboard?.writeText(activationUrl(token));
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Faculty Invitations
          </h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Issue one-time activation codes, track status, resend expired invites, and revoke access.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          Refresh
        </Button>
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

      {/* Issue One-Time Invitation */}
      <form
        onSubmit={handleCreate}
        className="bg-light-surface border border-light-outline-subtle rounded-md p-gutter-lg shadow-sm flex flex-col gap-gutter-md"
      >
        <div>
          <h2 className="font-title text-title-lg text-light-on-surface flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-light-primary" aria-hidden="true" />
            Issue one-time invitation code
          </h2>
          <p className="font-body text-body-sm text-light-on-surface-muted mt-1">
            Codes are hashed with SHA-256 on the server and displayed exactly once. They cannot be
            retrieved again after dismissal.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
          <label className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface">
              Faculty name <span className="text-light-error">*</span>
            </span>
            <Input
              value={invName}
              onChange={(e) => setInvName(e.target.value)}
              placeholder="Dr. Elena Vance"
              required
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface">
              Institutional email <span className="text-light-error">*</span>
            </span>
            <Input
              type="email"
              value={invEmail}
              onChange={(e) => setInvEmail(e.target.value)}
              placeholder="elena.vance@university.edu"
              required
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="font-label text-label-md text-light-on-surface">Department</span>
            <Input
              value={invDepartment}
              onChange={(e) => setInvDepartment(e.target.value)}
              placeholder="Computer Science"
            />
          </label>
        </div>

        {createError && (
          <div role="alert" className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="font-body text-body-sm">{createError}</span>
          </div>
        )}

        <div>
          <Button type="submit" disabled={creating}>
            <Plus className="w-4 h-4" />
            {creating ? "Issuing…" : "Issue Invitation Code"}
          </Button>
        </div>

        {createdInvite && (
          <div className="rounded-md border border-light-primary bg-primary-tint/40 p-gutter-md flex flex-col gap-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="font-label text-label-md text-light-primary block">
                  One-time code ready — copy it now
                </span>
                <span className="font-body text-body-sm text-light-on-surface-muted">
                  {createdInvite.name} ({createdInvite.email}) · expires{" "}
                  {new Date(createdInvite.expires_at).toLocaleString()}
                </span>
              </div>
              <button
                type="button"
                aria-label="Dismiss code"
                onClick={() => setCreatedInvite(null)}
                className="text-light-on-surface-subtle hover:text-light-on-surface"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <code className="flex-1 rounded bg-light-surface border border-light-outline-subtle px-3 py-2 font-mono text-body-sm text-light-on-surface break-all">
                {createdInvite.token}
              </code>
              <Button type="button" variant="outline" size="sm" onClick={() => copyCode(createdInvite.token)}>
                <Copy className="w-3.5 h-3.5" />
                {copiedCode ? "Copied code" : "Copy code"}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => copyLink(createdInvite.token)}>
                <Copy className="w-3.5 h-3.5" />
                {copiedLink ? "Copied link" : "Copy link"}
              </Button>
            </div>
            <span className="font-body text-body-sm text-light-on-warning-container">
              Only a secure hash is stored. Dismissing this banner permanently hides the code.
            </span>
          </div>
        )}
      </form>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 px-4 py-3 rounded bg-light-error-container text-light-on-error-container">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="font-body text-body-sm">{error}</span>
          </div>
          <Button variant="outline" size="sm" onClick={load}>
            Retry
          </Button>
        </div>
      )}

      {/* Search & Status Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-light-on-surface-subtle" />
          <Input
            className="pl-8"
            placeholder="Search email, name, department, or issuer…"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              setPage(0);
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(["all", "pending", "accepted", "expired", "revoked"] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => {
                setStatusFilter(status);
                setPage(0);
              }}
              className={cn(
                "px-3 py-1.5 rounded-full font-label text-label-md border capitalize transition-colors",
                statusFilter === status
                  ? "bg-primary-tint border-light-primary text-light-primary"
                  : "bg-light-surface border-light-outline-subtle text-light-on-surface-muted hover:text-light-on-surface"
              )}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
        {loading ? (
          <div className="py-10 text-center font-body text-body-sm text-light-on-surface-muted">
            Loading invitations…
          </div>
        ) : paginated.length === 0 ? (
          <div className="py-10 text-center font-body text-body-sm text-light-on-surface-muted">
            No invitations match the current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-subtle border-b border-light-outline-subtle">
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Recipient</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Department</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Issuer</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Created / Expires</th>
                  <th scope="col" className="px-gutter-md py-3 font-label text-label-md text-light-on-surface-muted">Status</th>
                  <th scope="col" className="px-gutter-md py-3 text-right font-label text-label-md text-light-on-surface-muted">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-subtle font-body text-body-sm">
                {paginated.map((inv) => (
                  <tr key={inv.id} className="hover:bg-light-surface-subtle/50">
                    <td className="px-gutter-md py-3.5">
                      <span className="font-medium text-light-on-surface block">
                        {inv.name || "Faculty invitation"}
                      </span>
                      <span className="text-light-on-surface-subtle">
                        {inv.email || "Any institutional email"}
                      </span>
                    </td>
                    <td className="px-gutter-md py-3.5 text-light-on-surface-muted">
                      {inv.department || "—"}
                    </td>
                    <td className="px-gutter-md py-3.5 text-light-on-surface-muted">
                      {inv.issuer_name || "System"}
                    </td>
                    <td className="px-gutter-md py-3.5 text-light-on-surface-subtle whitespace-nowrap">
                      <div>Issued: {new Date(inv.created_at).toLocaleDateString()}</div>
                      <div>Expires: {new Date(inv.expires_at).toLocaleDateString()}</div>
                    </td>
                    <td className="px-gutter-md py-3.5">
                      <Badge variant={invBadgeVariant(inv.status)}>{inv.status}</Badge>
                      {inv.revoke_reason && (
                        <span className="block text-light-on-surface-subtle mt-0.5 max-w-[180px] truncate">
                          {inv.revoke_reason}
                        </span>
                      )}
                    </td>
                    <td className="px-gutter-md py-3.5 text-right">
                      {inv.status === "pending" || inv.status === "expired" ? (
                        <div className="inline-flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={resendingId === inv.id}
                            onClick={() => handleResend(inv)}
                          >
                            <RotateCw className={cn("w-3.5 h-3.5", resendingId === inv.id && "animate-spin")} />
                            Resend
                          </Button>
                          {inv.status === "pending" && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setRevokeError(null);
                                setRevokeTarget(inv);
                              }}
                            >
                              <Ban className="w-3.5 h-3.5" />
                              Revoke
                            </Button>
                          )}
                        </div>
                      ) : (
                        <span className="text-light-on-surface-subtle">Code hidden</span>
                      )}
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
          Showing {paginated.length} of {filtered.length} invitation
          {filtered.length === 1 ? "" : "s"} · Page {page + 1} of {totalPages}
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

      <ReasonConfirmModal
        open={Boolean(revokeTarget)}
        title="Revoke invitation?"
        description={`This immediately invalidates the one-time code for ${
          revokeTarget?.email || revokeTarget?.name || "this faculty member"
        }.`}
        confirmLabel="Revoke Invitation"
        confirmVariant="danger"
        submitting={revoking}
        error={revokeError}
        onCancel={() => {
          setRevokeTarget(null);
          setRevokeError(null);
        }}
        onConfirm={confirmRevoke}
      />
    </div>
  );
}
