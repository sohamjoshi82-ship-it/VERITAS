"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  BarChart3,
  ClipboardCheck,
  FileCode2,
  GraduationCap,
  KeyRound,
  RefreshCw,
  ScrollText,
  UserCheck,
  UserX,
  Users,
} from "lucide-react";
import { api } from "@/lib/api";
import type { AdminOverview, ServiceState } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function serviceBadgeVariant(status: ServiceState): "success" | "warning" | "danger" | "neutral" {
  if (status === "operational") return "success";
  if (status === "degraded") return "warning";
  if (status === "down") return "danger";
  return "neutral";
}

function formatDateTime(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString();
}

function MetricCard({
  href,
  label,
  value,
  sublabel,
  icon: Icon,
  tone = "default",
}: {
  href: string;
  label: string;
  value: number;
  sublabel?: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: "default" | "success" | "warning" | "danger";
}) {
  const toneClass =
    tone === "success"
      ? "text-light-tertiary"
      : tone === "warning"
        ? "text-light-warning"
        : tone === "danger"
          ? "text-light-error"
          : "text-light-primary";
  return (
    <Link
      href={href}
      className="group bg-light-surface border border-light-outline-subtle rounded-md p-gutter-md shadow-sm hover:border-light-primary transition-colors duration-state-change flex flex-col gap-2"
    >
      <div className="flex items-center justify-between">
        <span className="font-label text-label-md text-light-on-surface-muted">{label}</span>
        <Icon className={cn("w-4 h-4", toneClass)} aria-hidden="true" />
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
          {value}
        </span>
        <ArrowRight className="w-4 h-4 text-light-on-surface-subtle group-hover:text-light-primary transition-colors" />
      </div>
      {sublabel && (
        <span className="font-body text-body-sm text-light-on-surface-subtle">{sublabel}</span>
      )}
    </Link>
  );
}

export default function AdminOverviewPage() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.admin.overview());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load institution overview.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = data?.counts;
  const degradedCount =
    data?.services.filter((s) => s.status === "down" || s.status === "degraded").length ?? 0;

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Institution Overview
          </h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            {data?.institution_name
              ? `Monitoring ${data.institution_name} accounts, invitations, analytics and service health.`
              : "Monitor institution accounts, invitations, analytics and platform health."}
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

      {loading && !data ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="h-28 rounded-md bg-light-surface-subtle border border-light-outline-subtle animate-pulse"
            />
          ))}
        </div>
      ) : counts ? (
        <>
          <section aria-label="Institution metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
            <MetricCard
              href="/admin/students"
              label="Students"
              value={counts.students}
              sublabel={`${counts.students_active} active · ${counts.students_suspended} suspended`}
              icon={Users}
            />
            <MetricCard
              href="/admin/students?status=active"
              label="Active Students"
              value={counts.students_active}
              sublabel="View active student accounts"
              icon={UserCheck}
              tone="success"
            />
            <MetricCard
              href="/admin/students?status=suspended"
              label="Suspended Students"
              value={counts.students_suspended}
              sublabel="Review suspended student accounts"
              icon={UserX}
              tone={counts.students_suspended > 0 ? "danger" : "default"}
            />
            <MetricCard
              href="/admin/faculty"
              label="Faculty"
              value={counts.teachers}
              sublabel={`${counts.teachers_active} active · ${counts.teachers_suspended} suspended`}
              icon={GraduationCap}
            />
            <MetricCard
              href="/admin/invitations"
              label="Pending Invitations"
              value={counts.pending_invitations}
              sublabel="Awaiting faculty activation"
              icon={KeyRound}
              tone={counts.pending_invitations > 0 ? "warning" : "default"}
            />
            <MetricCard
              href="/admin/analytics"
              label="Assessments"
              value={counts.assessments}
              sublabel="Institution-wide courses"
              icon={BarChart3}
            />
            <MetricCard
              href="/admin/analytics"
              label="Submissions"
              value={counts.submissions}
              sublabel="Student code submissions"
              icon={FileCode2}
            />
            <MetricCard
              href="/admin/analytics#reviews"
              label="Reviews Awaiting Action"
              value={counts.reviews_pending}
              sublabel="Pending or needs follow-up"
              icon={ClipboardCheck}
              tone={counts.reviews_pending > 0 ? "warning" : "default"}
            />
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-gutter-lg">
            <section className="lg:col-span-2 bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
              <div className="flex items-center justify-between px-gutter-lg py-gutter-md border-b border-light-outline-subtle">
                <h2 className="font-title text-title-lg text-light-on-surface flex items-center gap-2">
                  <ScrollText className="w-4 h-4 text-light-primary" aria-hidden="true" />
                  Recent Activity
                </h2>
                <Link
                  href="/admin/audit"
                  className="font-label text-label-md text-light-primary hover:underline"
                >
                  View audit log
                </Link>
              </div>
              {data.recent_activity.length === 0 ? (
                <div className="px-gutter-lg py-8 text-center font-body text-body-sm text-light-on-surface-muted">
                  No recent account, invitation, or audit activity yet.
                </div>
              ) : (
                <ul className="divide-y divide-light-outline-subtle">
                  {data.recent_activity.map((item, idx) => (
                    <li
                      key={`${item.kind}-${item.occurred_at}-${idx}`}
                      className="flex items-center justify-between gap-4 px-gutter-lg py-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Badge
                            variant={
                              item.kind === "invitation"
                                ? "warning"
                                : item.kind === "action"
                                  ? "neutral"
                                  : "success"
                            }
                          >
                            {item.kind}
                          </Badge>
                          <span className="font-body text-body-sm text-light-on-surface truncate">
                            {item.label}
                          </span>
                        </div>
                        {item.detail && (
                          <span className="font-body text-body-sm text-light-on-surface-subtle block truncate mt-0.5">
                            {item.detail}
                          </span>
                        )}
                      </div>
                      <span className="font-body text-body-sm text-light-on-surface-subtle whitespace-nowrap">
                        {formatDateTime(item.occurred_at)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
              <div className="flex items-center justify-between px-gutter-lg py-gutter-md border-b border-light-outline-subtle">
                <h2 className="font-title text-title-lg text-light-on-surface flex items-center gap-2">
                  <Activity className="w-4 h-4 text-light-primary" aria-hidden="true" />
                  System Health
                </h2>
                <Link
                  href="/admin/system-status"
                  className="font-label text-label-md text-light-primary hover:underline"
                >
                  Details
                </Link>
              </div>
              <div className="divide-y divide-light-outline-subtle">
                {data.services.map((service) => (
                  <div
                    key={service.key}
                    className="flex items-center justify-between gap-3 px-gutter-lg py-3"
                  >
                    <div className="min-w-0">
                      <div className="font-label text-label-md text-light-on-surface">
                        {service.label}
                      </div>
                      {service.detail && (
                        <div className="font-body text-body-sm text-light-on-surface-subtle truncate">
                          {service.detail}
                        </div>
                      )}
                    </div>
                    <Badge variant={serviceBadgeVariant(service.status)}>
                      {service.status.replace("_", " ")}
                    </Badge>
                  </div>
                ))}
              </div>
              {degradedCount > 0 && (
                <div className="px-gutter-lg py-3 bg-warning-tint border-t border-light-warning-container font-body text-body-sm text-light-on-warning-container">
                  {degradedCount} service{degradedCount === 1 ? "" : "s"} need attention.
                </div>
              )}
            </section>
          </div>

          <p className="font-body text-body-sm text-light-on-surface-subtle">
            Snapshot generated: {formatDateTime(data.generated_at)}
          </p>
        </>
      ) : null}
    </div>
  );
}
