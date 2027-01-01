"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, Check, FileText, Loader2, Search, ShieldAlert, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { api } from "@/lib/api";
import type { Assessment, Student, Submission } from "@/lib/types";
import { cn } from "@/lib/utils";

interface SearchHit {
  id: string;
  group: string;
  label: string;
  sublabel?: string;
  href: string;
}

function formatRelative(value?: string | null): string {
  if (!value) return "";
  // Mongo stores UTC datetimes without tzinfo. FastAPI can therefore return
  // an ISO timestamp with no suffix; browsers interpret that as local time.
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
  const normalized = hasTimezone ? value : `${value}Z`;
  const then = new Date(normalized).getTime();
  if (Number.isNaN(then)) return "";
  const diff = Math.max(0, Date.now() - then);
  const mins = Math.round(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(normalized).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function useWorkspaceData(enabled: boolean, includeStudents = false) {
  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedRef = useRef(false);

  const load = useCallback(async (force = false) => {
    if (loadedRef.current && !force) return;
    loadedRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const [a, s, st] = await Promise.all([
        api.listAssessments(),
        api.listSubmissions(),
        includeStudents ? api.listStudents() : Promise.resolve<Student[]>([]),
      ]);
      setAssessments(a);
      setSubmissions(s);
      setStudents(st);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load workspace data");
      loadedRef.current = false;
    } finally {
      setLoading(false);
    }
  }, [includeStudents]);

  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  return { assessments, submissions, students, loading, error, reload: load };
}

function useOutsideClick<T extends HTMLElement>(
  ref: React.RefObject<T | null>,
  onOutside: () => void,
  active: boolean
) {
  useEffect(() => {
    if (!active) return;
    const handler = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onOutside();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [ref, onOutside, active]);
}

export function GlobalSearch({
  isPrivileged,
  isAdmin = false,
}: {
  isPrivileged: boolean;
  isAdmin?: boolean;
}) {
  const router = useRouter();
  const reducedMotion = useReducedMotion();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useOutsideClick(containerRef, () => setOpen(false), open);

  const { assessments, submissions, students, loading, error, reload } = useWorkspaceData(
    open,
    isPrivileged
  );

  const hits = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const out: SearchHit[] = [];

    // Students (faculty/admin only — the API scopes this to the caller's university).
    if (isPrivileged) {
      for (const st of students) {
        const haystack = [st.name, st.email, st.student_number]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (haystack.includes(q)) {
          out.push({
            id: `stu-${st.id}`,
            group: "Students",
            label: st.name,
            sublabel: [st.email, st.student_number].filter(Boolean).join(" • "),
            href: isAdmin
              ? `/admin/students?q=${encodeURIComponent(st.email)}`
              : `/faculty/students?q=${encodeURIComponent(st.email)}`,
          });
        }
        if (out.length >= 6) break;
      }
    }

    for (const s of submissions) {
      const haystack = [s.student_identifier, s.original_filename, s.assessment_title, s.id]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (haystack.includes(q)) {
        out.push({
          id: `sub-${s.id}`,
          group: "Submissions",
          label: `${s.student_identifier} — ${s.original_filename || "submission"}`,
          sublabel: s.assessment_title || undefined,
          href: isPrivileged
            ? `/submissions/${s.id}/evidence`
            : `/submissions/${s.id}/analysis`,
        });
      }
      if (out.length >= 12) break;
    }

    for (const a of assessments) {
      const haystack = [a.title, a.description, a.status].filter(Boolean).join(" ").toLowerCase();
      if (a.title.toLowerCase().includes(q) || haystack.includes(q)) {
        out.push({
          id: `asmt-${a.id}`,
          group: "Assessments",
          label: a.title,
          sublabel: `${a.status} • ${a.submission_count ?? 0} submission(s)`,
          href: isAdmin
            ? `/admin/analytics?assessment_id=${encodeURIComponent(a.id)}`
            : isPrivileged
              ? "/faculty#submissions"
              : "/student",
        });
      }
      if (out.length >= 16) break;
    }

    return out;
  }, [query, assessments, submissions, students, isPrivileged, isAdmin]);

  const go = (href: string) => {
    setOpen(false);
    setQuery("");
    router.push(href);
  };

  const grouped = useMemo(() => {
    const map = new Map<string, SearchHit[]>();
    for (const hit of hits) {
      const list = map.get(hit.group) ?? [];
      list.push(hit);
      map.set(hit.group, list);
    }
    return Array.from(map.entries());
  }, [hits]);

  const showEmpty = query.trim().length >= 2 && !loading && !error && hits.length === 0;

  return (
    <div ref={containerRef} className="relative flex-1 hidden sm:flex items-center">
      <Search
        className="w-4 h-4 text-light-on-surface-subtle absolute left-3 pointer-events-none"
        aria-hidden="true"
      />
      <input
        type="search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => {
          setOpen(true);
          void reload();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter" && grouped[0]?.[1]?.[0]) go(grouped[0][1][0].href);
        }}
        placeholder={
          isPrivileged
            ? "Search students, assessments, or submissions..."
            : "Search assessments or your submissions..."
        }
        aria-label="Search the workspace"
        className="w-full pl-9 pr-3 py-1.5 rounded bg-light-surface-subtle border border-light-outline-subtle font-body text-body-sm text-light-on-surface placeholder:text-light-on-surface-subtle focus:outline-none focus:border-brand-indigo focus-visible:ring-2 focus-visible:ring-brand-indigo"
      />

      <AnimatePresence>
        {open && (query.trim().length >= 2 || loading || error) && (
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: -6, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: -6, scale: 0.985 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="absolute top-full left-0 right-0 mt-2 z-50 rounded-md border border-light-outline-subtle bg-light-surface shadow-lg overflow-hidden origin-top"
          >
          {loading && (
            <div className="flex items-center gap-2 px-4 py-3 text-light-on-surface-muted font-body text-body-sm">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              Searching…
            </div>
          )}
          {error && !loading && (
            <div className="px-4 py-3 text-light-error font-body text-body-sm">
              {error}
              <button
                type="button"
                onClick={() => void reload()}
                className="ml-2 underline"
              >
                Retry
              </button>
            </div>
          )}
          {showEmpty && (
            <div className="px-4 py-3 text-light-on-surface-muted font-body text-body-sm">
              No matches for “{query.trim()}”.
            </div>
          )}
          {!loading &&
            !error &&
            grouped.map(([group, items]) => (
              <div key={group} className="py-1">
                <div className="px-4 py-1 font-label text-label-sm text-light-on-surface-subtle uppercase tracking-wide">
                  {group}
                </div>
                {items.map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    onClick={() => go(hit.href)}
                    className="w-full text-left px-4 py-2 hover:bg-light-surface-subtle transition-colors duration-state-change"
                  >
                    <div className="font-body text-body-sm text-light-on-surface truncate">
                      {hit.label}
                    </div>
                    {hit.sublabel && (
                      <div className="font-body text-body-sm text-light-on-surface-subtle truncate">
                        {hit.sublabel}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

interface NotificationItem {
  id: string;
  title: string;
  detail: string;
  href: string;
  tone: "info" | "warning" | "danger";
  created_at?: string | null;
}

const READ_STORAGE_KEY = "veritas.notifications.read";

/** Persists which synthetic notification ids the user has dismissed/read. */
function useReadNotifications() {
  const [readIds, setReadIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(READ_STORAGE_KEY);
      if (raw) setReadIds(new Set(JSON.parse(raw) as string[]));
    } catch {
      /* corrupted storage — start fresh */
    }
  }, []);

  const persist = useCallback((next: Set<string>) => {
    setReadIds(next);
    try {
      window.localStorage.setItem(READ_STORAGE_KEY, JSON.stringify(Array.from(next)));
    } catch {
      /* storage unavailable (private mode) — keep in-memory only */
    }
  }, []);

  const markRead = useCallback(
    (id: string) => persist(new Set([...readIds, id])),
    [persist, readIds]
  );

  const markAllRead = useCallback(
    (ids: string[]) => persist(new Set(ids)),
    [persist]
  );

  return { readIds, markRead, markAllRead };
}

export function NotificationBell({ isPrivileged }: { isPrivileged: boolean }) {
  const reducedMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  useOutsideClick(containerRef, () => setOpen(false), open);
  const { readIds, markRead, markAllRead } = useReadNotifications();

  const { submissions, loading, error, reload } = useWorkspaceData(true);

  const items = useMemo<NotificationItem[]>(() => {
    const out: NotificationItem[] = [];
    for (const s of submissions) {
      const href = isPrivileged
        ? `/submissions/${s.id}/evidence`
        : `/submissions/${s.id}/analysis`;
      const label = `${s.student_identifier} — ${s.original_filename || "submission"}`;

      if (s.proctoring_suspended) {
        out.push({
          id: `sus-${s.id}`,
          title: isPrivileged ? "Proctoring: submission suspended" : "Your submission was suspended",
          detail: `${label} reached the proctoring violation limit.`,
          href,
          tone: "danger",
          created_at: s.proctoring_suspended_at || s.submitted_at,
        });
      } else if (s.proctoring_flagged) {
        out.push({
          id: `flag-${s.id}`,
          title: "Proctoring violation flagged",
          detail: `${label} exceeded the warning threshold.`,
          href,
          tone: "warning",
          created_at: s.proctoring_flagged_at || s.submitted_at,
        });
      }

      if (isPrivileged) {
        if (s.practical_status === "attempted") {
          out.push({
            id: `prac-${s.id}`,
            title: "Practical execution failed",
            detail: `${label} — latest run did not pass.`,
            href: `/submissions/${s.id}/practical`,
            tone: "warning",
            created_at: s.practical_latest_run_at || s.submitted_at,
          });
        }
        if (s.evidence_status === "pending" || s.evidence_status === "not_generated") {
          out.push({
            id: `rev-${s.id}`,
            title: "Evidence awaiting your review",
            detail: label,
            href,
            tone: "info",
            created_at: s.evidence_created_at || s.submitted_at,
          });
        }
      } else if (s.evidence_status === "approved" || s.evidence_status === "overridden") {
        out.push({
          id: `res-${s.id}`,
          title: "Result available",
          detail: label,
          href,
          tone: "info",
          created_at: s.evidence_reviewed_at || s.evidence_updated_at || s.submitted_at,
        });
      }
      if (out.length >= 12) break;
    }
    return out;
  }, [submissions, isPrivileged]);

  const unread = useMemo(
    () => items.filter((i) => !readIds.has(i.id)),
    [items, readIds]
  );

  const toneClass: Record<NotificationItem["tone"], string> = {
    info: "bg-primary-tint text-light-primary",
    warning: "bg-warning-tint text-light-on-warning-container",
    danger: "bg-light-error-container text-light-on-error-container",
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label="Notifications"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v);
          void reload(true);
        }}
        className="relative inline-flex items-center justify-center w-9 h-9 rounded border border-light-outline-subtle bg-light-surface text-light-on-surface-muted hover:text-light-on-surface transition-colors duration-state-change"
      >
        <Bell className="w-4 h-4" />
        {unread.length > 0 && (
          <motion.span
            key={unread.length}
            initial={reducedMotion ? false : { scale: 0.5, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 520, damping: 24 }}
            className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-brand-coral text-white font-label text-[10px] leading-4 text-center"
          >
            {unread.length > 9 ? "9+" : unread.length}
          </motion.span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: -6, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: -6, scale: 0.985 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="absolute right-0 top-full mt-2 z-50 w-80 rounded-md border border-light-outline-subtle bg-light-surface shadow-lg overflow-hidden origin-top-right"
          >
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-light-outline-subtle">
            <span className="font-title text-title-md text-light-on-surface">
              Notifications
              {unread.length > 0 && (
                <span className="ml-1.5 font-label text-label-sm text-light-on-surface-subtle">
                  ({unread.length} unread)
                </span>
              )}
            </span>
            <span className="flex items-center gap-2">
              {unread.length > 0 && (
                <button
                  type="button"
                  onClick={() => markAllRead(items.map((i) => i.id))}
                  className="font-label text-label-sm text-light-primary hover:underline"
                >
                  Mark all read
                </button>
              )}
              <button
                type="button"
                aria-label="Close notifications"
                onClick={() => setOpen(false)}
                className="text-light-on-surface-muted hover:text-light-on-surface"
              >
                <X className="w-4 h-4" />
              </button>
            </span>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {loading && (
              <div className="flex items-center gap-2 px-4 py-4 text-light-on-surface-muted font-body text-body-sm">
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Loading…
              </div>
            )}
            {error && !loading && (
              <div className="px-4 py-4 text-light-error font-body text-body-sm">
                {error}
                <button type="button" onClick={() => void reload()} className="ml-2 underline">
                  Retry
                </button>
              </div>
            )}
            {!loading && !error && items.length === 0 && (
              <div className="px-4 py-6 text-center text-light-on-surface-muted font-body text-body-sm">
                You’re all caught up.
              </div>
            )}
            {!loading &&
              !error &&
              items.map((item) => {
                const isRead = readIds.has(item.id);
                return (
                  <div
                    key={item.id}
                    className={cn(
                      "flex items-start gap-3 px-4 py-3 border-b border-light-outline-subtle last:border-b-0 transition-colors duration-state-change",
                      isRead ? "bg-light-surface" : "bg-primary-tint/30"
                    )}
                  >
                    <span
                      className={cn(
                        "w-8 h-8 rounded-full flex items-center justify-center shrink-0",
                        toneClass[item.tone]
                      )}
                    >
                      {item.tone === "danger" || item.tone === "warning" ? (
                        <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <FileText className="w-4 h-4" aria-hidden="true" />
                      )}
                    </span>
                    <Link
                      href={item.href}
                      onClick={() => {
                        markRead(item.id);
                        setOpen(false);
                      }}
                      className="min-w-0 flex-1"
                    >
                      <span
                        className={cn(
                          "block font-body text-body-sm text-light-on-surface",
                          !isRead && "font-medium"
                        )}
                      >
                        {item.title}
                      </span>
                      <span className="block font-body text-body-sm text-light-on-surface-subtle truncate">
                        {item.detail}
                      </span>
                      {item.created_at && (
                        <span className="block font-label text-label-sm text-light-on-surface-subtle mt-0.5">
                          {formatRelative(item.created_at)}
                        </span>
                      )}
                    </Link>
                    {!isRead && (
                      <button
                        type="button"
                        aria-label="Mark as read"
                        title="Mark as read"
                        onClick={() => markRead(item.id)}
                        className="shrink-0 mt-0.5 text-light-on-surface-subtle hover:text-light-primary"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })}
          </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
