"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AlertCircle, ArrowRight, Cpu, Play, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import type { Submission } from "@/lib/types";
import { SubmissionNav } from "@/components/submission-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function CodeAnalysisPage() {
  const params = useParams<{ id: string }>();
  const submissionId = params.id;

  const [submission, setSubmission] = useState<Submission | null>(null);
  const [llmSource, setLlmSource] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const sub = await api.getSubmission(submissionId);
      setSubmission(sub);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load submission");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [submissionId]);

  const handleAnalyze = async () => {
    setAnalyzing(true);
    setError(null);
    try {
      const res = await api.analyzeSubmission(submissionId);
      setLlmSource(res.llm_source);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Analysis failed");
    } finally {
      setAnalyzing(false);
    }
  };

  if (loading && !submission) {
    return (
      <div className="font-body text-body-sm text-light-on-surface-subtle">
        Loading submission analysis...
      </div>
    );
  }

  const ast = submission?.artifact_summary;

  return (
    <div className="space-y-6">
      <SubmissionNav submissionId={submissionId} />

      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Code &amp; AST Analysis
          </h1>
          <p className="font-body text-body-md text-light-on-surface-subtle mt-1">
            {submission?.original_filename} &bull; {submission?.student_identifier}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {llmSource === "demo_cache" && <Badge variant="violet">Demo Cache</Badge>}
          <Button onClick={handleAnalyze} disabled={analyzing}>
            <Play className="h-3.5 w-3.5" />
            {analyzing
              ? "Analyzing..."
              : submission?.analysis_status === "completed"
              ? "Re-run Analysis"
              : "Run AST & Concept Analysis"}
          </Button>
          <Link href={`/submissions/${submissionId}/viva`}>
            <Button variant="secondary">
              Proceed to AI Viva
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded border border-light-error-container bg-light-error-container/50 p-3 font-body text-body-sm text-light-on-error-container">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {ast && !ast.valid_syntax && (
        <div className="rounded border border-light-error-container bg-light-error-container/50 p-4 font-body text-body-sm text-light-on-error-container">
          <strong>Python Syntax Error:</strong> {ast.syntax_error}
        </div>
      )}

      {/* AI Artifact Summary */}
      {submission?.ai_summary && (
        <Card className="border-light-secondary-container">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 font-title text-title-md text-light-secondary">
              <Sparkles className="h-4 w-4" />
              AI-Generated Artifact Summary
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-body text-body-md leading-relaxed text-light-on-surface">
              {submission.ai_summary}
            </p>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Source Code */}
        <Card>
          <CardHeader>
            <CardTitle>Submitted Python Code</CardTitle>
            <CardDescription>
              Written explanation: &ldquo;{submission?.explanation}&rdquo;
            </CardDescription>
          </CardHeader>
          <CardContent>
            <pre className="overflow-x-auto rounded border border-light-outline-subtle bg-light-surface-subtle p-4 font-mono text-mono-sm leading-relaxed text-light-on-surface">
              {submission?.source_code
                .split("\n")
                .map((line, i) => `${String(i + 1).padStart(3, " ")} | ${line}`)
                .join("\n")}
            </pre>
          </CardContent>
        </Card>

        {/* AST Structure & Concepts */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-light-secondary" />
                AST Structural Extraction
              </CardTitle>
              <CardDescription>
                Static Python AST facts (code is never executed during analysis)
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 font-body text-body-md">
              {!ast ? (
                <p className="font-body text-body-sm text-light-on-surface-subtle">
                  Click &ldquo;Run AST &amp; Concept Analysis&rdquo; to extract code
                  structure.
                </p>
              ) : (
                <>
                  <div>
                    <div className="mb-1.5 font-label text-label-md text-light-on-surface-muted">
                      Functions ({ast.functions.length})
                    </div>
                    <div className="space-y-1.5">
                      {ast.functions.map((f) => (
                        <div
                          key={`${f.name}-${f.start_line}`}
                          className="flex items-center justify-between rounded border border-light-outline-subtle bg-light-surface-subtle px-3 py-1.5 font-mono text-mono-sm"
                        >
                          <span className="text-light-secondary">
                            def {f.name}({f.parameters.join(", ")})
                          </span>
                          <span className="text-light-on-surface-subtle">
                            L{f.start_line}–L{f.end_line}
                          </span>
                        </div>
                      ))}
                      {ast.functions.length === 0 && (
                        <span className="font-body text-body-sm text-light-on-surface-subtle">
                          None
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="mb-1 font-label text-label-md text-light-on-surface-muted">
                        Classes ({ast.classes.length})
                      </div>
                      {ast.classes.length > 0 ? (
                        ast.classes.map((c) => (
                          <Badge key={c.name} variant="violet" className="mb-1 mr-1">
                            {c.name} (L{c.start_line}–{c.end_line})
                          </Badge>
                        ))
                      ) : (
                        <span className="font-body text-body-sm text-light-on-surface-subtle">
                          None
                        </span>
                      )}
                    </div>

                    <div>
                      <div className="mb-1 font-label text-label-md text-light-on-surface-muted">
                        Imports ({ast.imports.length})
                      </div>
                      {ast.imports.length > 0 ? (
                        ast.imports.map((imp) => (
                          <Badge key={imp} variant="neutral" className="mb-1 mr-1 font-mono">
                            {imp}
                          </Badge>
                        ))
                      ) : (
                        <span className="font-body text-body-sm text-light-on-surface-subtle">
                          None
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 border-t border-light-outline-subtle pt-2 font-body text-body-sm">
                    <div className="rounded border border-light-outline-subtle bg-light-surface-subtle p-2">
                      <div className="text-light-on-surface-subtle">Loops</div>
                      <div className="text-base font-semibold text-light-on-surface">
                        {ast.loops.length}
                      </div>
                    </div>
                    <div className="rounded border border-light-outline-subtle bg-light-surface-subtle p-2">
                      <div className="text-light-on-surface-subtle">Conditionals</div>
                      <div className="text-base font-semibold text-light-on-surface">
                        {ast.conditionals.length}
                      </div>
                    </div>
                    <div className="rounded border border-light-outline-subtle bg-light-surface-subtle p-2">
                      <div className="text-light-on-surface-subtle">Returns</div>
                      <div className="text-base font-semibold text-light-on-surface">
                        {ast.returns.length}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Identified Concepts</CardTitle>
              <CardDescription>
                Programming concepts mapped to functions and line ranges
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {submission?.identified_concepts &&
              submission.identified_concepts.length > 0 ? (
                submission.identified_concepts.map((c, idx) => (
                  <div
                    key={idx}
                    className="space-y-1 rounded-md border border-light-outline-subtle bg-light-surface-subtle p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-title text-title-md text-light-primary">
                        {c.name}
                      </span>
                      {c.line_range && <Badge variant="blue">Lines {c.line_range}</Badge>}
                    </div>
                    <p className="font-body text-body-sm text-light-on-surface-muted">
                      {c.explanation}
                    </p>
                    {c.functions?.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {c.functions.map((fn) => (
                          <Badge key={fn} variant="neutral" className="font-mono">
                            {fn}()
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <p className="font-body text-body-sm text-light-on-surface-subtle">
                  Run analysis to map concepts to your code.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
