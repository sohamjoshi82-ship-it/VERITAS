"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import Editor from "@monaco-editor/react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Info,
  Play,
  RefreshCw,
  Terminal,
  XCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import type { PracticalRun, PracticalTask, Submission } from "@/lib/types";
import { SubmissionNav } from "@/components/submission-nav";
import { ProctoringGuard, ProctoringNotice } from "@/components/proctoring-guard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function PracticalVerificationPage() {
  const params = useParams<{ id: string }>();
  const submissionId = params.id;

  const [task, setTask] = useState<PracticalTask | null>(null);
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [code, setCode] = useState("");
  const [runs, setRuns] = useState<PracticalRun[]>([]);
  const [latestRun, setLatestRun] = useState<PracticalRun | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Running proctoring warning count (seeded from the submission on load).
  const [warningCount, setWarningCount] = useState(0);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const sub = await api.getSubmission(submissionId);
        setSubmission(sub);
        setWarningCount(sub.proctoring_violation_count ?? 0);
        const t = await api.getPractical(submissionId);
        setTask(t);
        setCode(t.original_code);
        const r = await api.listPracticalRuns(t.id);
        setRuns(r);
        if (r.length > 0) setLatestRun(r[0]);
      } catch {
        setTask(null);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [submissionId]);

  const handleGenerate = async (force = false) => {
    setGenerating(true);
    setError(null);
    try {
      const t = await api.generatePractical(submissionId, force);
      setTask(t);
      setCode(t.original_code);
      if (force) {
        setRuns([]);
        setLatestRun(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate practical task");
    } finally {
      setGenerating(false);
    }
  };

  const handleRun = async () => {
    if (!task) return;
    setRunning(true);
    setError(null);
    try {
      const run = await api.runPractical(task.id, code);
      setLatestRun(run);
      setRuns((prev) => [run, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Execution request failed");
    } finally {
      setRunning(false);
    }
  };

  // A task is only auto-graded when its generated tests were confirmed to pass against the
  // task's own reference solution. Otherwise a failing sandbox run must not read as a FAILED.
  const notAutoGraded = Boolean(task) && task?.validation_status !== "validated";

  if (loading) {
    return (
      <div className="font-body text-body-sm text-light-on-surface-subtle">
        Loading Practical Verification...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <ProctoringGuard
        active={Boolean(task)}
        context="Practical Task"
        submissionId={submissionId}
        initialViolationCount={submission?.proctoring_violation_count ?? 0}
        onViolation={setWarningCount}
        enforceFullscreen
      />
      <SubmissionNav submissionId={submissionId} />

      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Practical Verification Sandbox
          </h1>
          <p className="font-body text-body-md text-light-on-surface-subtle mt-1">
            Modify your code and run verification tests inside an isolated Docker container.
          </p>
          {task && (
            <div className="mt-2">
              <ProctoringNotice context="Practical Task" violationCount={warningCount} />
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {task?.llm_source === "demo_cache" && <Badge variant="violet">Demo Cache</Badge>}
          {task && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleGenerate(true)}
              disabled={generating}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {generating ? "Regenerating..." : "Regenerate Task"}
            </Button>
          )}
          <Link href={`/submissions/${submissionId}/evidence`}>
            <Button variant="secondary">
              View Evidence Report
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => handleGenerate(Boolean(task))}
            disabled={generating}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {generating ? "Retrying..." : "Try again"}
          </Button>
        </div>
      )}

      {notAutoGraded && (
        <div className="flex items-start gap-2 rounded border border-light-outline-subtle bg-light-surface-subtle p-3 font-body text-body-sm text-light-on-surface-muted">
          <Info className="h-4 w-4 shrink-0" />
          <span>
            These verification tests could not be validated against the task&apos;s reference
            solution, so sandbox results are shown for reference only and are not auto-graded.
            Regenerate the task to get a graded version.
          </span>
        </div>
      )}

      {!task ? (
        <Card>
          <CardHeader>
            <CardTitle>Generate Practical Task</CardTitle>
            <CardDescription>
              Create a targeted modification or debugging task based on your submitted code.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={() => handleGenerate()} disabled={generating}>
              <Terminal className="h-4 w-4" />
              {generating ? "Generating Task..." : "Generate Practical Task"}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {/* Task Description */}
          <Card className="border-light-secondary-container">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle>Practical Task</CardTitle>
                <Badge variant="blue">{task.task_type}</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="font-body text-body-md leading-relaxed text-light-on-surface">
                {task.task_description}
              </p>
              {task.test_summary.length > 0 && (
                <div className="space-y-1">
                  <div className="font-label text-label-md text-light-on-surface-muted">
                    Verification Criteria:
                  </div>
                  <ul className="list-inside list-disc space-y-0.5 font-body text-body-sm text-light-on-surface-muted">
                    {task.test_summary.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Monaco Editor */}
            <Card className="overflow-hidden">
              <CardHeader className="flex flex-row items-center justify-between pb-3">
                <div>
                  <CardTitle>Editable Python Code</CardTitle>
                  <CardDescription>Docker: --network none, 5s timeout, 128MB RAM</CardDescription>
                </div>
                <Button onClick={handleRun} disabled={running} size="sm">
                  <Play className="h-3.5 w-3.5" />
                  {running ? "Running in Docker..." : "Run in Sandbox"}
                </Button>
              </CardHeader>
              <CardContent className="border-t border-light-outline-subtle p-0">
                <Editor
                  height="400px"
                  defaultLanguage="python"
                  theme="light"
                  value={code}
                  onChange={(val) => setCode(val ?? "")}
                  options={{
                    minimap: { enabled: false },
                    fontSize: 13,
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                  }}
                />
              </CardContent>
            </Card>

            {/* Execution Results & Original Code */}
            <div className="space-y-4">
              <Card>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle>Execution Output</CardTitle>
                    {latestRun && (
                      <div className="flex items-center gap-2">
                        {notAutoGraded ? (
                          <Badge variant="neutral" className="gap-1">
                            <Info className="h-3 w-3" />
                            Not auto-graded
                          </Badge>
                        ) : (
                          <Badge
                            variant={latestRun.passed ? "success" : "danger"}
                            className="gap-1"
                          >
                            {latestRun.passed ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : (
                              <XCircle className="h-3 w-3" />
                            )}
                            {latestRun.passed ? "PASSED" : "FAILED"}
                          </Badge>
                        )}
                        <Badge variant="neutral">
                          {latestRun.execution_status} ({latestRun.execution_time}s)
                        </Badge>
                      </div>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 font-body text-body-sm">
                  {!latestRun ? (
                    <p className="text-light-on-surface-subtle">
                      Click &ldquo;Run in Sandbox&rdquo; to execute your modified code in Docker.
                    </p>
                  ) : (
                    <>
                      <div className="text-light-on-surface-muted">
                        Tests Passed: <strong>{latestRun.tests_passed}</strong> /{" "}
                        {latestRun.tests_total} &bull; Exit Code: {latestRun.exit_code}
                      </div>
                      <div>
                        <div className="mb-1 font-label text-label-md text-light-on-surface-muted">
                          STDOUT
                        </div>
                        <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded border border-light-outline-subtle bg-light-surface-subtle p-3 font-mono text-mono-sm text-light-tertiary">
                          {latestRun.stdout || "(empty)"}
                        </pre>
                      </div>
                      {latestRun.stderr && (
                        <div>
                          <div className="mb-1 font-label text-label-md text-light-on-surface-muted">
                            STDERR
                          </div>
                          <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded border border-light-error-container bg-light-error-container/40 p-3 font-mono text-mono-sm text-light-on-error-container">
                            {latestRun.stderr}
                          </pre>
                        </div>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle>Original Starter Code</CardTitle>
                </CardHeader>
                <CardContent>
                  <pre className="max-h-48 overflow-x-auto rounded border border-light-outline-subtle bg-light-surface-subtle p-3 font-mono text-mono-sm text-light-on-surface-muted">
                    {task.original_code}
                  </pre>
                </CardContent>
              </Card>

              {runs.length > 1 && (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle>Recent Runs ({runs.length})</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-1.5 font-body text-body-sm">
                    {runs.slice(0, 5).map((r) => (
                      <div
                        key={r.id}
                        className="flex items-center justify-between border-b border-light-outline-subtle pb-1 last:border-0"
                      >
                        <span className="text-light-on-surface-muted">
                          {notAutoGraded ? "Not graded" : r.passed ? "Passed" : "Failed"} (
                          {r.tests_passed}/{r.tests_total})
                        </span>
                        <span className="text-light-on-surface-subtle">
                          {r.execution_status} &bull; {r.execution_time}s
                        </span>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
