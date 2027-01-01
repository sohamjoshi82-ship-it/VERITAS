"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Activity, AlertCircle, Database, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface HealthPayload {
  status: string;
  mongodb: string;
  docker_sandbox: string;
  llm_provider: {
    provider: string;
    model?: string | null;
    configured: boolean;
    available: boolean;
    rate_limited: boolean;
    last_error?: string | null;
  };
  sandbox_image: string;
  demo_cache_enabled: boolean;
  checked_at: string;
}

function StatusRow({
  icon,
  label,
  value,
  healthy,
  detail,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  healthy: boolean;
  detail?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4 px-gutter-lg py-gutter-md border-b border-light-outline-subtle last:border-b-0">
      <div className="flex items-start gap-3 min-w-0">
        <span className="mt-0.5 text-light-on-surface-muted" aria-hidden="true">
          {icon}
        </span>
        <div className="min-w-0">
          <div className="font-label text-label-md text-light-on-surface">{label}</div>
          {detail && (
            <div className="font-body text-body-sm text-light-on-surface-subtle break-words">
              {detail}
            </div>
          )}
        </div>
      </div>
      <Badge variant={healthy ? "success" : "danger"}>{value}</Badge>
    </div>
  );
}

export default function StatusPage() {
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.health();
      setHealth(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to reach the health endpoint");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const llmConfigured = health?.llm_provider?.configured ?? false;

  return (
    <div className="flex flex-col gap-gutter-xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h1 className="font-headline text-headline-lg text-light-on-surface">System Status</h1>
          <p className="font-body text-body-md text-light-on-surface-muted">
            Live health of the VERITAS platform dependencies. AI features degrade gracefully when
            no provider is configured.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {error && (
        <div className="flex items-center gap-2 px-3 py-2 rounded bg-light-error-container text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="font-body text-body-sm">{error}</span>
        </div>
      )}

      <section className="bg-light-surface border border-light-outline-subtle rounded-md overflow-hidden shadow-sm">
        <div className="flex items-center justify-between px-gutter-lg py-gutter-md border-b border-light-outline-subtle">
          <span className="font-title text-title-lg text-light-on-surface">Overall</span>
          {health && (
            <Badge variant={health.status === "ok" ? "success" : "warning"}>
              {health.status}
            </Badge>
          )}
        </div>
        {loading && !health ? (
          <div className="px-gutter-lg py-8 font-body text-body-sm text-light-on-surface-muted">
            Checking system status…
          </div>
        ) : health ? (
          <>
            <StatusRow
              icon={<Database className="w-4 h-4" />}
              label="MongoDB"
              value={health.mongodb}
              healthy={health.mongodb === "connected"}
              detail="Primary datastore for assessments, submissions and evidence."
            />
            <StatusRow
              icon={<ShieldCheck className="w-4 h-4" />}
              label="Docker Sandbox"
              value={health.docker_sandbox}
              healthy={health.docker_sandbox === "available"}
              detail={`Ephemeral runner image: ${health.sandbox_image}`}
            />
            <StatusRow
              icon={<Activity className="w-4 h-4" />}
              label="LLM Provider"
              value={
                llmConfigured
                  ? health.llm_provider.available
                    ? "available"
                    : "unavailable"
                  : "not configured"
              }
              healthy={!llmConfigured || health.llm_provider.available}
              detail={
                llmConfigured
                  ? `${health.llm_provider.provider}${health.llm_provider.model ? ` • ${health.llm_provider.model}` : ""}${
                      health.llm_provider.last_error
                        ? ` • last error: ${health.llm_provider.last_error}`
                        : ""
                    }`
                  : "Optional. Rule-based analysis and viva remain fully functional."
              }
            />
            <StatusRow
              icon={<Sparkles className="w-4 h-4" />}
              label="Offline Demo Cache"
              value={health.demo_cache_enabled ? "enabled" : "disabled"}
              healthy={true}
              detail="Deterministic cached responses for seeded A/B/C demo submissions."
            />
          </>
        ) : null}
      </section>

      {health && (
        <p className="font-body text-body-sm text-light-on-surface-subtle">
          Last checked: {new Date(health.checked_at).toLocaleString()}
        </p>
      )}
    </div>
  );
}
