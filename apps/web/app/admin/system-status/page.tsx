"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Database,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import { api } from "@/lib/api";
import type { ServiceHealth, ServiceState, SystemStatusResponse } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function badgeVariant(status: ServiceState): "success" | "warning" | "danger" | "neutral" {
  if (status === "operational") return "success";
  if (status === "degraded") return "warning";
  if (status === "down") return "danger";
  return "neutral";
}

function serviceIcon(key: string) {
  switch (key) {
    case "api":
      return <Server className="w-4 h-4" aria-hidden="true" />;
    case "database":
      return <Database className="w-4 h-4" aria-hidden="true" />;
    case "sandbox":
      return <ShieldCheck className="w-4 h-4" aria-hidden="true" />;
    case "demo_cache":
      return <Sparkles className="w-4 h-4" aria-hidden="true" />;
    default:
      return <Activity className="w-4 h-4" aria-hidden="true" />;
  }
}

function ServiceRow({ service }: { service: ServiceHealth }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 px-gutter-lg py-gutter-md border-b border-light-outline-subtle last:border-b-0">
      <div className="flex items-start gap-3 min-w-0">
        <span className="mt-0.5 text-light-on-surface-muted shrink-0">
          {serviceIcon(service.key)}
        </span>
        <div className="min-w-0 flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-label text-label-md text-light-on-surface">
              {service.label}
            </span>
            {service.response_ms !== null && service.response_ms !== undefined && (
              <span className="font-mono text-body-sm text-light-on-surface-subtle">
                {service.response_ms.toFixed(1)} ms
              </span>
            )}
          </div>
          {service.detail && (
            <p className="font-body text-body-sm text-light-on-surface-muted">
              {service.detail}
            </p>
          )}
          {service.remediation && (
            <p className="flex items-start gap-1.5 font-body text-body-sm text-light-on-warning-container bg-warning-tint border border-light-warning-container rounded px-2.5 py-1.5 mt-1">
              <Wrench className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{service.remediation}</span>
            </p>
          )}
          {service.checked_at && (
            <span className="font-body text-body-sm text-light-on-surface-subtle">
              Last checked: {new Date(service.checked_at).toLocaleString()}
            </span>
          )}
        </div>
      </div>
      <Badge variant={badgeVariant(service.status)} className="shrink-0 self-start">
        {service.status.replace("_", " ")}
      </Badge>
    </div>
  );
}

export default function AdminSystemStatusPage() {
  const [status, setStatus] = useState<SystemStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStatus(await api.admin.systemStatus());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load system status.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const incidents =
    status?.services.filter((s) => s.status === "down" || s.status === "degraded") ?? [];

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            System Status
          </h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Operational health and response latency for platform services. Secrets, raw logs,
            and internal configuration values are never exposed here.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          Run Check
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

      {status && (
        <div
          className={cn(
            "flex items-center gap-3 px-gutter-lg py-gutter-md rounded-md border",
            status.status === "operational"
              ? "bg-light-surface border-light-outline-subtle text-light-on-surface"
              : status.status === "degraded"
                ? "bg-warning-tint border-light-warning-container text-light-on-warning-container"
                : "bg-light-error-container border-light-error text-light-on-error-container"
          )}
        >
          {status.status === "operational" ? (
            <CheckCircle2 className="w-5 h-5 text-light-tertiary shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="w-5 h-5 shrink-0" aria-hidden="true" />
          )}
          <div className="flex-1">
            <div className="font-title text-title-md">
              {status.status === "operational"
                ? "All configured services operational"
                : status.status === "degraded"
                  ? "Some services are degraded"
                  : "Service outage detected"}
            </div>
            <div className="font-body text-body-sm opacity-90">
              {incidents.length === 0
                ? "No active incidents."
                : `${incidents.length} active incident${incidents.length === 1 ? "" : "s"}: ${incidents
                    .map((i) => i.label)
                    .join(", ")}`}
            </div>
          </div>
          <Badge variant={badgeVariant(status.status)}>{status.status}</Badge>
        </div>
      )}

      <section className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
        <div className="px-gutter-lg py-gutter-md border-b border-light-outline-subtle">
          <h2 className="font-title text-title-lg text-light-on-surface">
            Configured Services
          </h2>
        </div>
        {loading && !status ? (
          <div className="px-gutter-lg py-8 font-body text-body-sm text-light-on-surface-muted">
            Checking platform services…
          </div>
        ) : status ? (
          <div>
            {status.services.map((service) => (
              <ServiceRow key={service.key} service={service} />
            ))}
          </div>
        ) : null}
      </section>

      {status?.intelligence && (
        <section className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
          <div className="px-gutter-lg py-gutter-md border-b border-light-outline-subtle">
            <h2 className="font-title text-title-lg text-light-on-surface">AI routing and quality</h2>
            <p className="font-body text-body-sm text-light-on-surface-muted mt-1">
              Aggregate provider diagnostics only. Prompts, answers, source code, and credentials are not shown.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-gutter-lg">
            <div className="rounded border border-light-outline-subtle p-3">
              <div className="font-body text-body-sm text-light-on-surface-muted">Primary provider</div>
              <div className="font-label text-label-md text-light-on-surface">
                {status.intelligence.provider ?? "Not configured"}
                {status.intelligence.model ? " · " + status.intelligence.model : ""}
              </div>
            </div>
            <div className="rounded border border-light-outline-subtle p-3">
              <div className="font-body text-body-sm text-light-on-surface-muted">Local model</div>
              <div className="font-label text-label-md text-light-on-surface">
                {status.intelligence.local_provider
                  ? status.intelligence.local_provider + " · " + (status.intelligence.local_model ?? "configured") + (status.intelligence.local_available ? " · online" : " · offline")
                  : "Not configured"}
              </div>
            </div>
            <div className="rounded border border-light-outline-subtle p-3">
              <div className="font-body text-body-sm text-light-on-surface-muted">Secondary provider</div>
              <div className="font-label text-label-md text-light-on-surface">
                {status.intelligence.secondary_provider ?? "Not configured"}
              </div>
            </div>
            <div className="rounded border border-light-outline-subtle p-3">
              <div className="font-body text-body-sm text-light-on-surface-muted">Cloud student data</div>
              <div className="font-label text-label-md text-light-on-surface">
                {status.intelligence.cloud_student_data_allowed ? "Institution policy permits; consent still required" : "Blocked by institution policy"}
              </div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-t border-light-outline-subtle text-light-on-surface-muted font-label text-label-sm">
                  <th className="px-gutter-lg py-2">Task / last model</th>
                  <th className="px-3 py-2">Provider attempts</th>
                  <th className="px-3 py-2">Avg latency</th>
                  <th className="px-3 py-2">Failures</th>
                  <th className="px-3 py-2">Fallbacks</th>
                  <th className="px-3 py-2">Retries</th>
                  <th className="px-3 py-2">Cache hits / rate</th>
                  <th className="px-3 py-2">Tokens / estimated cost</th>
                  <th className="px-gutter-lg py-2">Validation failures</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(status.intelligence.task_metrics ?? {}).map(([task, metric]) => (
                  <tr key={task} className="border-t border-light-outline-subtle text-light-on-surface font-body text-body-sm">
                    <td className="px-gutter-lg py-2 font-medium">
                      <div>{task}</div>
                      <div className="font-normal text-light-on-surface-muted">
                        {metric.last_provider ?? "—"}
                        {metric.last_model ? " · " + metric.last_model : ""}
                      </div>
                    </td>
                    <td className="px-3 py-2">{metric.requests}</td>
                    <td className="px-3 py-2">{metric.average_latency_ms.toFixed(1)} ms</td>
                    <td className="px-3 py-2">{metric.failures}</td>
                    <td className="px-3 py-2">{metric.fallbacks}</td>
                    <td className="px-3 py-2">{metric.retries}</td>
                    <td className="px-3 py-2">{metric.cache_hits} / {metric.cache_hit_rate.toFixed(1)}%</td>
                    <td className="px-3 py-2">
                      {metric.input_tokens + metric.output_tokens === 0 ? "Usage unavailable" : `${metric.input_tokens.toLocaleString()} in / ${metric.output_tokens.toLocaleString()} out`}
                      <div className="text-light-on-surface-muted">
                        {metric.cost_available === 0 ? "Cost unavailable" : `est. $${metric.estimated_cost_usd.toFixed(6)}`}
                      </div>
                    </td>
                    <td className="px-gutter-lg py-2">{metric.validation_failures}</td>
                  </tr>
                ))}
                {Object.keys(status.intelligence.task_metrics ?? {}).length === 0 && (
                  <tr><td colSpan={9} className="px-gutter-lg py-4 text-light-on-surface-muted">No AI tasks recorded in this API process yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {status && (
        <p className="font-body text-body-sm text-light-on-surface-subtle">
          Last successful check: {new Date(status.checked_at).toLocaleString()}
        </p>
      )}
    </div>
  );
}
